import "server-only";
import { SIGNUP_CREDITS } from "../billing";
import { randomBytes } from "node:crypto";
import { TASK_ID_RE } from "../hi3d/core";
import { db, hasDb } from "../server/db";
import { readLocalState, withLocalState } from "../server/local-state";
import type {
  CreditLedgerEntry,
  CreditLedgerEventType,
  CreditSummary,
  Hi3dJobRecord,
  JobCreditState,
  JobProviderStatus,
} from "../auth/types";

/**
 * Internal StarSight generation quota accounts, job state machine, and immutable transition ledger.
 *
 * StarSight allocations are internal generation quotas (not purchased/transferable Hi3D credits):
 *   available = allowance - reserved - used
 *   invariants: allowance >= 0, reserved >= 0, used >= 0, available >= 0
 *
 * All reserve/settle/release/refund/adjust operations execute atomically (single-statement CTEs with
 * row-level locks in Postgres, or serialized mutex transactions in local/test mode) and enforce
 * idempotency keys in `pd_credit_ledger` so concurrent submissions or retries never overspend or double-debit.
 */

export class QuotaError extends Error {
  constructor(
    message: string,
    readonly code:
      | "bad_request"
      | "not_found"
      | "not_owner"
      | "expired"
      | "over_cap"
      | "insufficient_credits"
      | "quote_used"
      | "invalid_transition"
      | "already_applied",
    readonly status: number,
  ) {
    super(message);
  }
}

const newId = (prefix: string) => `${prefix}_${randomBytes(12).toString("hex")}`;

function toSummary(row: { allowance: number; reserved: number; used: number; updatedAt: number }): CreditSummary {
  const allowance = Number(row.allowance);
  const reserved = Number(row.reserved);
  const used = Number(row.used);
  return {
    allowance,
    reserved,
    used,
    available: Math.max(0, allowance - reserved - used),
    updatedAt: Number(row.updatedAt),
  };
}

interface JobRow {
  id: string;
  user_id: string;
  user_email?: string;
  user_name?: string;
  quote_id: string;
  item_id: string | null;
  item_name: string | null;
  prompt: string;
  credits_quoted: number;
  credits_reserved: number;
  credits_settled: number;
  credit_state: JobCreditState;
  provider_status: JobProviderStatus;
  provider_task_id: string | null;
  last_error: string | null;
  created_at: string | number;
  updated_at: string | number;
}

function mapJobRow(r: JobRow): Hi3dJobRecord {
  return {
    id: r.id,
    userId: r.user_id,
    ...(r.user_email !== undefined ? { userEmail: r.user_email } : {}),
    ...(r.user_name !== undefined ? { userName: r.user_name } : {}),
    quoteId: r.quote_id,
    itemId: r.item_id,
    itemName: r.item_name,
    prompt: r.prompt,
    creditsQuoted: Number(r.credits_quoted),
    creditsReserved: Number(r.credits_reserved),
    creditsSettled: Number(r.credits_settled),
    creditState: r.credit_state,
    providerStatus: r.provider_status,
    providerTaskId: r.provider_task_id,
    lastError: r.last_error,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

interface LedgerRow {
  id: string;
  user_id: string;
  user_email?: string;
  actor_user_id: string | null;
  actor_email?: string | null;
  job_id: string | null;
  event_type: CreditLedgerEventType;
  delta_allowance: number;
  delta_reserved: number;
  delta_used: number;
  allowance_after: number;
  reserved_after: number;
  used_after: number;
  available_after: number;
  reason: string;
  idempotency_key: string;
  created_at: string | number;
}

function mapLedgerRow(r: LedgerRow): CreditLedgerEntry {
  return {
    id: r.id,
    userId: r.user_id,
    ...(r.user_email !== undefined ? { userEmail: r.user_email } : {}),
    actorUserId: r.actor_user_id,
    ...(r.actor_email !== undefined ? { actorEmail: r.actor_email } : {}),
    jobId: r.job_id,
    eventType: r.event_type,
    deltaAllowance: Number(r.delta_allowance),
    deltaReserved: Number(r.delta_reserved),
    deltaUsed: Number(r.delta_used),
    allowanceAfter: Number(r.allowance_after),
    reservedAfter: Number(r.reserved_after),
    usedAfter: Number(r.used_after),
    availableAfter: Number(r.available_after),
    reason: r.reason,
    idempotencyKey: r.idempotency_key,
    createdAt: Number(r.created_at),
  };
}

export async function getCreditSummary(userId: string): Promise<CreditSummary> {
  const now = Date.now();
  if (hasDb()) {
    const sql = await db();
    await sql`INSERT INTO pd_credit_accounts (user_id, allowance, reserved, used, updated_at)
              VALUES (${userId}, 0, 0, 0, ${now})
              ON CONFLICT (user_id) DO NOTHING`;
    const rows = (await sql`
      SELECT allowance, reserved, used, updated_at FROM pd_credit_accounts WHERE user_id = ${userId}
    `) as { allowance: number; reserved: number; used: number; updated_at: string }[];
    const r = rows[0];
    if (!r) return { allowance: 0, reserved: 0, used: 0, available: 0, updatedAt: now };
    return toSummary({ allowance: r.allowance, reserved: r.reserved, used: r.used, updatedAt: Number(r.updated_at) });
  }
  return withLocalState((s) => {
    const acct = (s.creditAccounts[userId] ??= { userId, allowance: 0, reserved: 0, used: 0, updatedAt: now });
    return toSummary(acct);
  });
}

/**
 * Admin action: grant (`delta > 0`) or reduce (`delta < 0`) a user's remaining credit allowance.
 * Records actor & mandatory reason in `pd_credit_ledger`. Cannot reduce available credits below zero.
 */
export async function adjustUserAllowance(input: {
  targetUserId: string;
  /** The admin who made the change; null for the app itself (the sign-up grant). */
  actorUserId: string | null;
  delta: number;
  reason: string;
  /** Makes a one-time grant safe to retry: a second call with the same key changes nothing. */
  idempotencyKey?: string;
}): Promise<{ credits: CreditSummary; ledgerEntry: CreditLedgerEntry }> {
  const delta = input.delta;
  const reason = input.reason.trim().slice(0, 500);
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 1_000_000) {
    throw new QuotaError("Credit adjustment must be a non-zero whole number (up to 1,000,000).", "bad_request", 400);
  }
  if (reason.length < 3) {
    throw new QuotaError("Please provide a short reason (at least 3 characters) for this credit change.", "bad_request", 400);
  }

  const now = Date.now();
  const ledgerId = newId("led");
  const eventType: CreditLedgerEventType = delta > 0 ? "grant" : "reduce";
  const idemKey = input.idempotencyKey ?? `adjust:${ledgerId}`;

  if (hasDb()) {
    const sql = await db();
    const userExists = (await sql`SELECT 1 FROM pd_users WHERE id = ${input.targetUserId}`) as unknown[];
    if (!userExists.length) throw new QuotaError("User not found.", "not_found", 404);
    await sql`INSERT INTO pd_credit_accounts (user_id, allowance, reserved, used, updated_at)
              VALUES (${input.targetUserId}, 0, 0, 0, ${now})
              ON CONFLICT (user_id) DO NOTHING`;

    const rows = (await sql`
      WITH updated_acct AS (
        UPDATE pd_credit_accounts
        SET allowance = allowance + ${delta},
            updated_at = ${now}
        WHERE user_id = ${input.targetUserId}
          AND (allowance + ${delta} - reserved - used) >= 0
          AND (allowance + ${delta}) >= 0
        RETURNING user_id, allowance, reserved, used, updated_at
      ),
      inserted_ledger AS (
        INSERT INTO pd_credit_ledger (
          id, user_id, actor_user_id, job_id, event_type,
          delta_allowance, delta_reserved, delta_used,
          allowance_after, reserved_after, used_after, available_after,
          reason, idempotency_key, created_at
        )
        SELECT
          ${ledgerId}, a.user_id, ${input.actorUserId}, NULL, ${eventType},
          ${delta}, 0, 0,
          a.allowance, a.reserved, a.used, (a.allowance - a.reserved - a.used),
          ${reason}, ${idemKey}, ${now}
        FROM updated_acct a
        RETURNING *
      )
      SELECT l.* FROM inserted_ledger l
    `) as LedgerRow[];

    if (!rows[0]) {
      throw new QuotaError(
        "Cannot reduce allowance below currently reserved and used credits (available credits cannot be negative).",
        "insufficient_credits",
        409,
      );
    }
    const entry = mapLedgerRow(rows[0]);
    return {
      credits: {
        allowance: entry.allowanceAfter,
        reserved: entry.reservedAfter,
        used: entry.usedAfter,
        available: entry.availableAfter,
        updatedAt: now,
      },
      ledgerEntry: entry,
    };
  }

  return withLocalState((s) => {
    if (!s.users[input.targetUserId]) throw new QuotaError("User not found.", "not_found", 404);
    const done = input.idempotencyKey ? s.ledger.find((e) => e.idempotencyKey === input.idempotencyKey) : undefined;
    if (done) throw new QuotaError("This credit grant was already applied.", "already_applied", 409);
    const acct = (s.creditAccounts[input.targetUserId] ??= {
      userId: input.targetUserId,
      allowance: 0,
      reserved: 0,
      used: 0,
      updatedAt: now,
    });
    const nextAllowance = acct.allowance + delta;
    const nextAvailable = nextAllowance - acct.reserved - acct.used;
    if (nextAllowance < 0 || nextAvailable < 0) {
      throw new QuotaError(
        "Cannot reduce allowance below currently reserved and used credits (available credits cannot be negative).",
        "insufficient_credits",
        409,
      );
    }
    acct.allowance = nextAllowance;
    acct.updatedAt = now;
    const entry: CreditLedgerEntry = {
      id: ledgerId,
      userId: input.targetUserId,
      actorUserId: input.actorUserId,
      jobId: null,
      eventType,
      deltaAllowance: delta,
      deltaReserved: 0,
      deltaUsed: 0,
      allowanceAfter: acct.allowance,
      reservedAfter: acct.reserved,
      usedAfter: acct.used,
      availableAfter: nextAvailable,
      reason,
      idempotencyKey: idemKey,
      createdAt: now,
    };
    s.ledger.push(entry);
    return { credits: toSummary(acct), ledgerEntry: entry };
  });
}

/* ───────── quotes ───────── */

export const QUOTE_TTL_MS = 30 * 60_000;

export async function saveQuoteRecord(input: {
  quoteId: string;
  userId: string;
  itemId?: string | null;
  itemName?: string | null;
  prompt: string;
  credits: number;
  ttlMs?: number;
}): Promise<{ expiresAt: number }> {
  const credits = Math.ceil(input.credits);
  if (!Number.isFinite(credits) || credits <= 0) {
    throw new QuotaError("The 3D generator returned an invalid price.", "bad_request", 400);
  }
  const now = Date.now();
  const expiresAt = now + (input.ttlMs ?? QUOTE_TTL_MS);
  const itemId = input.itemId ? input.itemId.slice(0, 80) : null;
  const itemName = input.itemName ? input.itemName.slice(0, 120) : null;

  if (hasDb()) {
    const sql = await db();
    await sql`DELETE FROM pd_hi3d_quotes WHERE expires_at < ${now} AND consumed_at IS NULL`;
    await sql`
      INSERT INTO pd_hi3d_quotes (quote_id, user_id, item_id, item_name, prompt, credits, created_at, expires_at, consumed_at)
      VALUES (${input.quoteId}, ${input.userId}, ${itemId}, ${itemName}, ${input.prompt}, ${credits}, ${now}, ${expiresAt}, NULL)
      ON CONFLICT (quote_id) DO NOTHING
    `;
    return { expiresAt };
  }

  await withLocalState((s) => {
    for (const [k, q] of Object.entries(s.quotes)) {
      if (q.expiresAt < now && q.consumedAt === null) delete s.quotes[k];
    }
    if (!s.quotes[input.quoteId]) {
      s.quotes[input.quoteId] = {
        quoteId: input.quoteId,
        userId: input.userId,
        itemId,
        itemName,
        prompt: input.prompt,
        credits,
        createdAt: now,
        expiresAt,
        consumedAt: null,
      };
    }
  });
  return { expiresAt };
}

/* ───────── atomic reserve / settle / release / ambiguous / refund / reconcile ───────── */

export type ReserveOutcome =
  | { outcome: "reserved"; job: Hi3dJobRecord; credits: CreditSummary }
  | { outcome: "existing"; job: Hi3dJobRecord; credits: CreditSummary };

/**
 * Atomically validate a quote, claim it once, reserve credits from the user's StarSight quota,
 * create the job row, and write the `reserve` ledger entry BEFORE submitting to Hi3D.
 *
 * Guarantees:
 * - Concurrent calls with the SAME quoteId never reserve twice or create two jobs: the loser gets `{ outcome: "existing", job }`.
 * - Concurrent calls with DIFFERENT quoteIds exceeding available balance never overspend: the second fails with `insufficient_credits`
 *   and leaves its quote unconsumed.
 */
export async function reserveCreditsForQuote(input: {
  quoteId: string;
  userId: string;
  maxCredits: number;
}): Promise<ReserveOutcome> {
  const now = Date.now();
  const jobId = newId("job");
  const ledgerId = newId("led");

  if (hasDb()) {
    const sql = await db();
    await sql`INSERT INTO pd_credit_accounts (user_id, allowance, reserved, used, updated_at)
              VALUES (${input.userId}, 0, 0, 0, ${now})
              ON CONFLICT (user_id) DO NOTHING`;

    const reservedRows = (await sql`
      WITH target_quote AS (
        SELECT quote_id, user_id, item_id, item_name, prompt, credits
        FROM pd_hi3d_quotes
        WHERE quote_id = ${input.quoteId}
          AND user_id = ${input.userId}
          AND consumed_at IS NULL
          AND expires_at >= ${now}
          AND credits <= ${input.maxCredits}
        FOR UPDATE
      ),
      reserved_acct AS (
        UPDATE pd_credit_accounts a
        SET reserved = a.reserved + q.credits,
            updated_at = ${now}
        FROM target_quote q
        WHERE a.user_id = q.user_id
          AND (a.allowance - a.reserved - a.used) >= q.credits
        RETURNING a.user_id, a.allowance, a.reserved, a.used, q.quote_id, q.item_id, q.item_name, q.prompt, q.credits
      ),
      claimed_quote AS (
        UPDATE pd_hi3d_quotes q
        SET consumed_at = ${now}
        FROM reserved_acct r
        WHERE q.quote_id = r.quote_id
          AND q.consumed_at IS NULL
        RETURNING q.quote_id
      ),
      inserted_job AS (
        INSERT INTO pd_hi3d_jobs (
          id, user_id, quote_id, item_id, item_name, prompt,
          credits_quoted, credits_reserved, credits_settled,
          credit_state, provider_status, provider_task_id, last_error,
          created_at, updated_at
        )
        SELECT
          ${jobId}, r.user_id, r.quote_id, r.item_id, r.item_name, r.prompt,
          r.credits, r.credits, 0,
          'reserved', 'submitting', NULL, NULL,
          ${now}, ${now}
        FROM reserved_acct r
        JOIN claimed_quote c ON c.quote_id = r.quote_id
        RETURNING *
      ),
      inserted_ledger AS (
        INSERT INTO pd_credit_ledger (
          id, user_id, actor_user_id, job_id, event_type,
          delta_allowance, delta_reserved, delta_used,
          allowance_after, reserved_after, used_after, available_after,
          reason, idempotency_key, created_at
        )
        SELECT
          ${ledgerId}, r.user_id, r.user_id, j.id, 'reserve',
          0, r.credits, 0,
          r.allowance, r.reserved, r.used, (r.allowance - r.reserved - r.used),
          'Reserved ' || r.credits || ' credits for Hi3D quote ' || r.quote_id,
          ${`job:${jobId}:reserve`},
          ${now}
        FROM reserved_acct r
        JOIN inserted_job j ON j.quote_id = r.quote_id
        RETURNING id
      )
      SELECT j.*, r.allowance, r.reserved, r.used
      FROM inserted_job j
      JOIN reserved_acct r ON true
      JOIN inserted_ledger l ON true
    `) as (JobRow & { allowance: number; reserved: number; used: number })[];

    if (reservedRows[0]) {
      const r = reservedRows[0];
      return {
        outcome: "reserved",
        job: mapJobRow(r),
        credits: toSummary({ allowance: r.allowance, reserved: r.reserved, used: r.used, updatedAt: now }),
      };
    }

    // Did not reserve — inspect why cleanly
    const quoteRows = (await sql`
      SELECT quote_id, user_id, credits, expires_at, consumed_at FROM pd_hi3d_quotes WHERE quote_id = ${input.quoteId}
    `) as { quote_id: string; user_id: string; credits: number; expires_at: string; consumed_at: string | null }[];
    const q = quoteRows[0];
    if (!q) throw new QuotaError("That price has expired. Get a new one (it is free).", "expired", 400);
    if (q.user_id !== input.userId) {
      throw new QuotaError("This quote belongs to a different account.", "not_owner", 403);
    }
    if (q.consumed_at !== null) {
      const existingJobs = (await sql`SELECT * FROM pd_hi3d_jobs WHERE quote_id = ${input.quoteId} AND user_id = ${input.userId}`) as JobRow[];
      if (existingJobs[0]) {
        return {
          outcome: "existing",
          job: mapJobRow(existingJobs[0]),
          credits: await getCreditSummary(input.userId),
        };
      }
      throw new QuotaError("That quote was already used. Get a new quote first.", "quote_used", 409);
    }
    if (Number(q.expires_at) < now) {
      throw new QuotaError("That price has expired. Get a new one (it is free).", "expired", 400);
    }
    if (Number(q.credits) > input.maxCredits) {
      throw new QuotaError(
        `This model costs ${q.credits} credits, more than the ${input.maxCredits}-credit limit set for this app.`,
        "over_cap",
        400,
      );
    }
    const acct = await getCreditSummary(input.userId);
    throw new QuotaError(
      `Not enough StarSight credits available (need ${q.credits}, have ${acct.available}). Ask an admin to grant a demo budget.`,
      "insufficient_credits",
      402,
    );
  }

  return withLocalState((s) => {
    const q = s.quotes[input.quoteId];
    if (!q) throw new QuotaError("That price has expired. Get a new one (it is free).", "expired", 400);
    if (q.userId !== input.userId) {
      throw new QuotaError("This quote belongs to a different account.", "not_owner", 403);
    }
    const acct = (s.creditAccounts[input.userId] ??= {
      userId: input.userId,
      allowance: 0,
      reserved: 0,
      used: 0,
      updatedAt: now,
    });

    if (q.consumedAt !== null) {
      const existing = Object.values(s.jobs).find((j) => j.quoteId === input.quoteId && j.userId === input.userId);
      if (existing) {
        return { outcome: "existing" as const, job: structuredClone(existing), credits: toSummary(acct) };
      }
      throw new QuotaError("That quote was already used. Get a new quote first.", "quote_used", 409);
    }
    if (q.expiresAt < now) {
      throw new QuotaError("That price has expired. Get a new one (it is free).", "expired", 400);
    }
    if (q.credits > input.maxCredits) {
      throw new QuotaError(
        `This model costs ${q.credits} credits, more than the ${input.maxCredits}-credit limit set for this app.`,
        "over_cap",
        400,
      );
    }
    const available = acct.allowance - acct.reserved - acct.used;
    if (available < q.credits) {
      throw new QuotaError(
        `Not enough StarSight credits available (need ${q.credits}, have ${available}). Ask an admin to grant a demo budget.`,
        "insufficient_credits",
        402,
      );
    }

    q.consumedAt = now;
    acct.reserved += q.credits;
    acct.updatedAt = now;

    const job: Hi3dJobRecord = {
      id: jobId,
      userId: input.userId,
      quoteId: q.quoteId,
      itemId: q.itemId,
      itemName: q.itemName,
      prompt: q.prompt,
      creditsQuoted: q.credits,
      creditsReserved: q.credits,
      creditsSettled: 0,
      creditState: "reserved",
      providerStatus: "submitting",
      providerTaskId: null,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    };
    s.jobs[jobId] = job;
    s.ledger.push({
      id: ledgerId,
      userId: input.userId,
      actorUserId: input.userId,
      jobId,
      eventType: "reserve",
      deltaAllowance: 0,
      deltaReserved: q.credits,
      deltaUsed: 0,
      allowanceAfter: acct.allowance,
      reservedAfter: acct.reserved,
      usedAfter: acct.used,
      availableAfter: acct.allowance - acct.reserved - acct.used,
      reason: `Reserved ${q.credits} credits for 3D quote ${q.quoteId}`,
      idempotencyKey: `job:${jobId}:reserve`,
      createdAt: now,
    });
    return { outcome: "reserved" as const, job: structuredClone(job), credits: toSummary(acct) };
  });
}

/**
 * Settle a reserved job once against an accepted provider submission (or admin reconciliation).
 * Idempotent: calling settle again on an already settled job does NOT debit a second time.
 */
export async function settleJob(input: {
  jobId: string;
  providerTaskId: string | null;
  actorUserId?: string | null;
  reason?: string;
  eventType?: "settle" | "reconcile_settle";
}): Promise<{ job: Hi3dJobRecord; credits: CreditSummary; alreadyApplied: boolean }> {
  const now = Date.now();
  const ledgerId = newId("led");
  const eventType = input.eventType ?? "settle";
  const reason = (input.reason ?? (input.providerTaskId ? `Settled accepted 3D task ${input.providerTaskId}` : "Settled 3D generation")).slice(0, 500);
  const nextProviderStatus: JobProviderStatus = input.providerTaskId ? "running" : "done";

  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`
      WITH target_job AS (
        SELECT id, user_id, credits_reserved, provider_task_id
        FROM pd_hi3d_jobs
        WHERE id = ${input.jobId}
          AND credit_state = 'reserved'
        FOR UPDATE
      ),
      updated_job AS (
        UPDATE pd_hi3d_jobs j
        SET credit_state = 'settled',
            provider_status = ${nextProviderStatus},
            provider_task_id = COALESCE(${input.providerTaskId}, j.provider_task_id),
            credits_settled = t.credits_reserved,
            credits_reserved = 0,
            last_error = NULL,
            updated_at = ${now}
        FROM target_job t
        WHERE j.id = t.id
        RETURNING j.*, t.credits_reserved AS settled_amount
      ),
      updated_acct AS (
        UPDATE pd_credit_accounts a
        SET reserved = a.reserved - j.settled_amount,
            used = a.used + j.settled_amount,
            updated_at = ${now}
        FROM updated_job j
        WHERE a.user_id = j.user_id
        RETURNING a.allowance, a.reserved, a.used
      ),
      inserted_ledger AS (
        INSERT INTO pd_credit_ledger (
          id, user_id, actor_user_id, job_id, event_type,
          delta_allowance, delta_reserved, delta_used,
          allowance_after, reserved_after, used_after, available_after,
          reason, idempotency_key, created_at
        )
        SELECT
          ${ledgerId}, j.user_id, ${input.actorUserId ?? null}, j.id, ${eventType},
          0, -j.settled_amount, j.settled_amount,
          a.allowance, a.reserved, a.used, (a.allowance - a.reserved - a.used),
          ${reason}, ${`job:${input.jobId}:settle`}, ${now}
        FROM updated_job j
        JOIN updated_acct a ON true
        ON CONFLICT (idempotency_key) DO NOTHING
        RETURNING id
      )
      SELECT j.*, a.allowance, a.reserved, a.used
      FROM updated_job j
      JOIN updated_acct a ON true
    `) as (JobRow & { allowance: number; reserved: number; used: number })[];

    if (rows[0]) {
      const r = rows[0];
      return {
        job: mapJobRow(r),
        credits: toSummary({ allowance: r.allowance, reserved: r.reserved, used: r.used, updatedAt: now }),
        alreadyApplied: false,
      };
    }

    const existing = await getJobById(input.jobId);
    if (!existing) throw new QuotaError("Generation job not found.", "not_found", 404);
    if (existing.creditState === "settled") {
      return { job: existing, credits: await getCreditSummary(existing.userId), alreadyApplied: true };
    }
    throw new QuotaError(`Cannot settle a job whose credits are already ${existing.creditState}.`, "invalid_transition", 409);
  }

  return withLocalState((s) => {
    const job = s.jobs[input.jobId];
    if (!job) throw new QuotaError("Generation job not found.", "not_found", 404);
    const acct = (s.creditAccounts[job.userId] ??= { userId: job.userId, allowance: 0, reserved: 0, used: 0, updatedAt: now });
    if (job.creditState === "settled") {
      return { job: structuredClone(job), credits: toSummary(acct), alreadyApplied: true };
    }
    if (job.creditState !== "reserved") {
      throw new QuotaError(`Cannot settle a job whose credits are already ${job.creditState}.`, "invalid_transition", 409);
    }

    const amount = job.creditsReserved;
    job.creditState = "settled";
    job.providerStatus = nextProviderStatus;
    if (input.providerTaskId) job.providerTaskId = input.providerTaskId;
    job.creditsSettled = amount;
    job.creditsReserved = 0;
    job.lastError = null;
    job.updatedAt = now;

    acct.reserved -= amount;
    acct.used += amount;
    acct.updatedAt = now;

    const idemKey = `job:${job.id}:settle`;
    if (!s.ledger.some((l) => l.idempotencyKey === idemKey)) {
      s.ledger.push({
        id: ledgerId,
        userId: job.userId,
        actorUserId: input.actorUserId ?? job.userId,
        jobId: job.id,
        eventType,
        deltaAllowance: 0,
        deltaReserved: -amount,
        deltaUsed: amount,
        allowanceAfter: acct.allowance,
        reservedAfter: acct.reserved,
        usedAfter: acct.used,
        availableAfter: acct.allowance - acct.reserved - acct.used,
        reason,
        idempotencyKey: idemKey,
        createdAt: now,
      });
    }
    return { job: structuredClone(job), credits: toSummary(acct), alreadyApplied: false };
  });
}

/**
 * Release a reserved job on definitive uncharged provider rejection (or admin reconciliation).
 * Idempotent: calling release again on an already released job does NOT release twice.
 */
export async function releaseJob(input: {
  jobId: string;
  providerStatus: "rejected" | "failed";
  errorMessage: string | null;
  actorUserId?: string | null;
  reason?: string;
  eventType?: "release" | "reconcile_release";
}): Promise<{ job: Hi3dJobRecord; credits: CreditSummary; alreadyApplied: boolean }> {
  const now = Date.now();
  const ledgerId = newId("led");
  const eventType = input.eventType ?? "release";
  const reason = (input.reason ?? input.errorMessage ?? "Released reservation after uncharged failure").slice(0, 500);

  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`
      WITH target_job AS (
        SELECT id, user_id, credits_reserved
        FROM pd_hi3d_jobs
        WHERE id = ${input.jobId}
          AND credit_state = 'reserved'
        FOR UPDATE
      ),
      updated_job AS (
        UPDATE pd_hi3d_jobs j
        SET credit_state = 'released',
            provider_status = ${input.providerStatus},
            credits_reserved = 0,
            last_error = ${input.errorMessage},
            updated_at = ${now}
        FROM target_job t
        WHERE j.id = t.id
        RETURNING j.*, t.credits_reserved AS released_amount
      ),
      updated_acct AS (
        UPDATE pd_credit_accounts a
        SET reserved = a.reserved - j.released_amount,
            updated_at = ${now}
        FROM updated_job j
        WHERE a.user_id = j.user_id
        RETURNING a.allowance, a.reserved, a.used
      ),
      inserted_ledger AS (
        INSERT INTO pd_credit_ledger (
          id, user_id, actor_user_id, job_id, event_type,
          delta_allowance, delta_reserved, delta_used,
          allowance_after, reserved_after, used_after, available_after,
          reason, idempotency_key, created_at
        )
        SELECT
          ${ledgerId}, j.user_id, ${input.actorUserId ?? null}, j.id, ${eventType},
          0, -j.released_amount, 0,
          a.allowance, a.reserved, a.used, (a.allowance - a.reserved - a.used),
          ${reason}, ${`job:${input.jobId}:release`}, ${now}
        FROM updated_job j
        JOIN updated_acct a ON true
        ON CONFLICT (idempotency_key) DO NOTHING
        RETURNING id
      )
      SELECT j.*, a.allowance, a.reserved, a.used
      FROM updated_job j
      JOIN updated_acct a ON true
    `) as (JobRow & { allowance: number; reserved: number; used: number })[];

    if (rows[0]) {
      const r = rows[0];
      return {
        job: mapJobRow(r),
        credits: toSummary({ allowance: r.allowance, reserved: r.reserved, used: r.used, updatedAt: now }),
        alreadyApplied: false,
      };
    }

    const existing = await getJobById(input.jobId);
    if (!existing) throw new QuotaError("Generation job not found.", "not_found", 404);
    if (existing.creditState === "released") {
      return { job: existing, credits: await getCreditSummary(existing.userId), alreadyApplied: true };
    }
    throw new QuotaError(`Cannot release a job whose credits are already ${existing.creditState}.`, "invalid_transition", 409);
  }

  return withLocalState((s) => {
    const job = s.jobs[input.jobId];
    if (!job) throw new QuotaError("Generation job not found.", "not_found", 404);
    const acct = (s.creditAccounts[job.userId] ??= { userId: job.userId, allowance: 0, reserved: 0, used: 0, updatedAt: now });
    if (job.creditState === "released") {
      return { job: structuredClone(job), credits: toSummary(acct), alreadyApplied: true };
    }
    if (job.creditState !== "reserved") {
      throw new QuotaError(`Cannot release a job whose credits are already ${job.creditState}.`, "invalid_transition", 409);
    }

    const amount = job.creditsReserved;
    job.creditState = "released";
    job.providerStatus = input.providerStatus;
    job.creditsReserved = 0;
    job.lastError = input.errorMessage;
    job.updatedAt = now;

    acct.reserved -= amount;
    acct.updatedAt = now;

    const idemKey = `job:${job.id}:release`;
    if (!s.ledger.some((l) => l.idempotencyKey === idemKey)) {
      s.ledger.push({
        id: ledgerId,
        userId: job.userId,
        actorUserId: input.actorUserId ?? job.userId,
        jobId: job.id,
        eventType,
        deltaAllowance: 0,
        deltaReserved: -amount,
        deltaUsed: 0,
        allowanceAfter: acct.allowance,
        reservedAfter: acct.reserved,
        usedAfter: acct.used,
        availableAfter: acct.allowance - acct.reserved - acct.used,
        reason,
        idempotencyKey: idemKey,
        createdAt: now,
      });
    }
    return { job: structuredClone(job), credits: toSummary(acct), alreadyApplied: false };
  });
}

/**
 * Mark an uncertain provider submission as `ambiguous`, keeping credits reserved until an admin reconciles it.
 */
export async function markJobAmbiguous(input: {
  jobId: string;
  errorMessage: string;
}): Promise<{ job: Hi3dJobRecord; credits: CreditSummary }> {
  const now = Date.now();
  const ledgerId = newId("led");
  const msg = input.errorMessage.slice(0, 500);

  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`
      WITH updated_job AS (
        UPDATE pd_hi3d_jobs
        SET provider_status = 'ambiguous',
            last_error = ${msg},
            updated_at = ${now}
        WHERE id = ${input.jobId}
          AND credit_state = 'reserved'
        RETURNING *
      ),
      acct AS (
        SELECT user_id, allowance, reserved, used
        FROM pd_credit_accounts
        WHERE user_id IN (SELECT user_id FROM updated_job)
      ),
      inserted_ledger AS (
        INSERT INTO pd_credit_ledger (
          id, user_id, actor_user_id, job_id, event_type,
          delta_allowance, delta_reserved, delta_used,
          allowance_after, reserved_after, used_after, available_after,
          reason, idempotency_key, created_at
        )
        SELECT
          ${ledgerId}, j.user_id, NULL, j.id, 'ambiguous_hold',
          0, 0, 0,
          a.allowance, a.reserved, a.used, (a.allowance - a.reserved - a.used),
          ${`Held reserved credits pending admin reconciliation: ${msg}`},
          ${`job:${input.jobId}:ambiguous`},
          ${now}
        FROM updated_job j
        JOIN acct a ON a.user_id = j.user_id
        ON CONFLICT (idempotency_key) DO NOTHING
        RETURNING id
      )
      SELECT j.*, a.allowance, a.reserved, a.used
      FROM updated_job j
      JOIN acct a ON a.user_id = j.user_id
    `) as (JobRow & { allowance: number; reserved: number; used: number })[];

    if (rows[0]) {
      const r = rows[0];
      return {
        job: mapJobRow(r),
        credits: toSummary({ allowance: r.allowance, reserved: r.reserved, used: r.used, updatedAt: now }),
      };
    }
    const existing = await getJobById(input.jobId);
    if (!existing) throw new QuotaError("Generation job not found.", "not_found", 404);
    return { job: existing, credits: await getCreditSummary(existing.userId) };
  }

  return withLocalState((s) => {
    const job = s.jobs[input.jobId];
    if (!job) throw new QuotaError("Generation job not found.", "not_found", 404);
    const acct = (s.creditAccounts[job.userId] ??= { userId: job.userId, allowance: 0, reserved: 0, used: 0, updatedAt: now });
    if (job.creditState === "reserved") {
      job.providerStatus = "ambiguous";
      job.lastError = msg;
      job.updatedAt = now;
      const idemKey = `job:${job.id}:ambiguous`;
      if (!s.ledger.some((l) => l.idempotencyKey === idemKey)) {
        s.ledger.push({
          id: ledgerId,
          userId: job.userId,
          actorUserId: null,
          jobId: job.id,
          eventType: "ambiguous_hold",
          deltaAllowance: 0,
          deltaReserved: 0,
          deltaUsed: 0,
          allowanceAfter: acct.allowance,
          reservedAfter: acct.reserved,
          usedAfter: acct.used,
          availableAfter: acct.allowance - acct.reserved - acct.used,
          reason: `Held reserved credits pending admin reconciliation: ${msg}`,
          idempotencyKey: idemKey,
          createdAt: now,
        });
      }
    }
    return { job: structuredClone(job), credits: toSummary(acct) };
  });
}

/**
 * Refund a settled job once when the provider confirms an uncharged failure/refund or an admin reconciles a refund.
 * Idempotent: cannot refund twice.
 */
export async function refundSettledJob(input: {
  jobId: string;
  actorUserId?: string | null;
  reason: string;
}): Promise<{ job: Hi3dJobRecord; credits: CreditSummary; alreadyApplied: boolean }> {
  const now = Date.now();
  const ledgerId = newId("led");
  const reason = input.reason.trim().slice(0, 500);

  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`
      WITH target_job AS (
        SELECT id, user_id, credits_settled
        FROM pd_hi3d_jobs
        WHERE id = ${input.jobId}
          AND credit_state = 'settled'
          AND credits_settled > 0
        FOR UPDATE
      ),
      updated_job AS (
        UPDATE pd_hi3d_jobs j
        SET credit_state = 'released',
            credits_settled = 0,
            updated_at = ${now}
        FROM target_job t
        WHERE j.id = t.id
        RETURNING j.*, t.credits_settled AS refund_amount
      ),
      updated_acct AS (
        UPDATE pd_credit_accounts a
        SET used = a.used - j.refund_amount,
            updated_at = ${now}
        FROM updated_job j
        WHERE a.user_id = j.user_id
          AND a.used >= j.refund_amount
        RETURNING a.allowance, a.reserved, a.used
      ),
      inserted_ledger AS (
        INSERT INTO pd_credit_ledger (
          id, user_id, actor_user_id, job_id, event_type,
          delta_allowance, delta_reserved, delta_used,
          allowance_after, reserved_after, used_after, available_after,
          reason, idempotency_key, created_at
        )
        SELECT
          ${ledgerId}, j.user_id, ${input.actorUserId ?? null}, j.id, 'refund',
          0, 0, -j.refund_amount,
          a.allowance, a.reserved, a.used, (a.allowance - a.reserved - a.used),
          ${reason}, ${`job:${input.jobId}:refund`}, ${now}
        FROM updated_job j
        JOIN updated_acct a ON true
        ON CONFLICT (idempotency_key) DO NOTHING
        RETURNING id
      )
      SELECT j.*, a.allowance, a.reserved, a.used
      FROM updated_job j
      JOIN updated_acct a ON true
    `) as (JobRow & { allowance: number; reserved: number; used: number })[];

    if (rows[0]) {
      const r = rows[0];
      return {
        job: mapJobRow(r),
        credits: toSummary({ allowance: r.allowance, reserved: r.reserved, used: r.used, updatedAt: now }),
        alreadyApplied: false,
      };
    }

    const existing = await getJobById(input.jobId);
    if (!existing) throw new QuotaError("Generation job not found.", "not_found", 404);
    if (existing.creditState === "released") {
      return { job: existing, credits: await getCreditSummary(existing.userId), alreadyApplied: true };
    }
    throw new QuotaError(`Cannot refund a job in state ${existing.creditState}.`, "invalid_transition", 409);
  }

  return withLocalState((s) => {
    const job = s.jobs[input.jobId];
    if (!job) throw new QuotaError("Generation job not found.", "not_found", 404);
    const acct = (s.creditAccounts[job.userId] ??= { userId: job.userId, allowance: 0, reserved: 0, used: 0, updatedAt: now });
    if (job.creditState === "released") {
      return { job: structuredClone(job), credits: toSummary(acct), alreadyApplied: true };
    }
    if (job.creditState !== "settled" || job.creditsSettled <= 0) {
      throw new QuotaError(`Cannot refund a job in state ${job.creditState}.`, "invalid_transition", 409);
    }

    const amount = job.creditsSettled;
    job.creditState = "released";
    job.creditsSettled = 0;
    job.updatedAt = now;

    acct.used = Math.max(0, acct.used - amount);
    acct.updatedAt = now;

    const idemKey = `job:${job.id}:refund`;
    if (!s.ledger.some((l) => l.idempotencyKey === idemKey)) {
      s.ledger.push({
        id: ledgerId,
        userId: job.userId,
        actorUserId: input.actorUserId ?? null,
        jobId: job.id,
        eventType: "refund",
        deltaAllowance: 0,
        deltaReserved: 0,
        deltaUsed: -amount,
        allowanceAfter: acct.allowance,
        reservedAfter: acct.reserved,
        usedAfter: acct.used,
        availableAfter: acct.allowance - acct.reserved - acct.used,
        reason,
        idempotencyKey: idemKey,
        createdAt: now,
      });
    }
    return { job: structuredClone(job), credits: toSummary(acct), alreadyApplied: false };
  });
}

/**
 * Admin reconciliation for ambiguous submissions (`settle` or `release`) or failed settled jobs (`refund`).
 */
export async function reconcileJob(input: {
  jobId: string;
  actorUserId: string;
  action: "settle" | "release" | "refund";
  reason: string;
  providerTaskId?: string | null;
}): Promise<{ job: Hi3dJobRecord; credits: CreditSummary; alreadyApplied: boolean }> {
  const reason = input.reason.trim().slice(0, 500);
  if (reason.length < 3) {
    throw new QuotaError("Please provide a reconciliation reason (at least 3 characters).", "bad_request", 400);
  }
  const job = await getJobById(input.jobId);
  if (!job) throw new QuotaError("Generation job not found.", "not_found", 404);

  if (input.action === "settle") {
    const taskId = input.providerTaskId?.trim() || null;
    if (taskId && !TASK_ID_RE.test(taskId)) {
      throw new QuotaError("Provider task ID has an invalid format.", "bad_request", 400);
    }
    if (job.creditState !== "reserved") {
      if (job.creditState === "settled") return { job, credits: await getCreditSummary(job.userId), alreadyApplied: true };
      throw new QuotaError(`Job credits are already ${job.creditState} and cannot be settled.`, "invalid_transition", 409);
    }
    return settleJob({
      jobId: job.id,
      providerTaskId: taskId,
      actorUserId: input.actorUserId,
      reason,
      eventType: "reconcile_settle",
    });
  }

  if (input.action === "release") {
    if (job.creditState !== "reserved") {
      if (job.creditState === "released") return { job, credits: await getCreditSummary(job.userId), alreadyApplied: true };
      throw new QuotaError(`Job credits are already ${job.creditState} and cannot be released.`, "invalid_transition", 409);
    }
    return releaseJob({
      jobId: job.id,
      providerStatus: "rejected",
      errorMessage: `Released by admin: ${reason}`,
      actorUserId: input.actorUserId,
      reason,
      eventType: "reconcile_release",
    });
  }

  if (input.action === "refund") {
    if (job.providerStatus !== "failed") {
      throw new QuotaError("Only failed settled jobs can be refunded via reconciliation.", "invalid_transition", 409);
    }
    return refundSettledJob({
      jobId: job.id,
      actorUserId: input.actorUserId,
      reason,
    });
  }

  throw new QuotaError("Unsupported reconciliation action.", "bad_request", 400);
}

/* ───────── job & ledger queries ───────── */

export async function updateJobProviderStatus(
  jobId: string,
  providerStatus: JobProviderStatus,
  lastError: string | null = null,
): Promise<Hi3dJobRecord | null> {
  const now = Date.now();
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`
      UPDATE pd_hi3d_jobs
      SET provider_status = ${providerStatus},
          last_error = ${lastError},
          updated_at = ${now}
      WHERE id = ${jobId}
      RETURNING *
    `) as JobRow[];
    return rows[0] ? mapJobRow(rows[0]) : null;
  }
  return withLocalState((s) => {
    const job = s.jobs[jobId];
    if (!job) return null;
    job.providerStatus = providerStatus;
    job.lastError = lastError;
    job.updatedAt = now;
    return structuredClone(job);
  });
}

export async function getJobById(jobId: string): Promise<Hi3dJobRecord | null> {
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`SELECT * FROM pd_hi3d_jobs WHERE id = ${jobId}`) as JobRow[];
    return rows[0] ? mapJobRow(rows[0]) : null;
  }
  return readLocalState((s) => (s.jobs[jobId] ? structuredClone(s.jobs[jobId]) : null));
}

export async function getJobByTaskId(taskId: string): Promise<Hi3dJobRecord | null> {
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`SELECT * FROM pd_hi3d_jobs WHERE provider_task_id = ${taskId}`) as JobRow[];
    return rows[0] ? mapJobRow(rows[0]) : null;
  }
  return readLocalState((s) => {
    const found = Object.values(s.jobs).find((j) => j.providerTaskId === taskId);
    return found ? structuredClone(found) : null;
  });
}

export async function listJobsForUser(userId: string, limit = 50): Promise<Hi3dJobRecord[]> {
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`
      SELECT * FROM pd_hi3d_jobs WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT ${limit}
    `) as JobRow[];
    return rows.map(mapJobRow);
  }
  return readLocalState((s) =>
    Object.values(s.jobs)
      .filter((j) => j.userId === userId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit)
      .map((j) => structuredClone(j)),
  );
}

export async function listAllJobs(limit = 100): Promise<Hi3dJobRecord[]> {
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`
      SELECT j.*, u.email AS user_email, u.name AS user_name
      FROM pd_hi3d_jobs j
      LEFT JOIN pd_users u ON u.id = j.user_id
      ORDER BY j.created_at DESC
      LIMIT ${limit}
    `) as JobRow[];
    return rows.map(mapJobRow);
  }
  return readLocalState((s) =>
    Object.values(s.jobs)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit)
      .map((j) => ({
        ...structuredClone(j),
        userEmail: s.users[j.userId]?.email,
        userName: s.users[j.userId]?.name,
      })),
  );
}

export async function listLedgerForUser(userId: string, limit = 100): Promise<CreditLedgerEntry[]> {
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`
      SELECT l.*, u.email AS user_email, a.email AS actor_email
      FROM pd_credit_ledger l
      LEFT JOIN pd_users u ON u.id = l.user_id
      LEFT JOIN pd_users a ON a.id = l.actor_user_id
      WHERE l.user_id = ${userId}
      ORDER BY l.created_at DESC
      LIMIT ${limit}
    `) as LedgerRow[];
    return rows.map(mapLedgerRow);
  }
  return readLocalState((s) =>
    s.ledger
      .filter((l) => l.userId === userId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit)
      .map((l) => ({
        ...structuredClone(l),
        userEmail: s.users[l.userId]?.email,
        actorEmail: l.actorUserId ? (s.users[l.actorUserId]?.email ?? null) : null,
      })),
  );
}

export async function listAllLedger(limit = 150): Promise<CreditLedgerEntry[]> {
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`
      SELECT l.*, u.email AS user_email, a.email AS actor_email
      FROM pd_credit_ledger l
      LEFT JOIN pd_users u ON u.id = l.user_id
      LEFT JOIN pd_users a ON a.id = l.actor_user_id
      ORDER BY l.created_at DESC
      LIMIT ${limit}
    `) as LedgerRow[];
    return rows.map(mapLedgerRow);
  }
  return readLocalState((s) =>
    [...s.ledger]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit)
      .map((l) => ({
        ...structuredClone(l),
        userEmail: s.users[l.userId]?.email,
        actorEmail: l.actorUserId ? (s.users[l.actorUserId]?.email ?? null) : null,
      })),
  );
}

/**
 * The Free plan's one-time credits for a new planner, recorded in the ledger with no admin as actor. Safe to call twice:
 * the second call finds the same idempotency key and adds nothing. Never throws, so sign-in cannot fail on it.
 */
export async function grantSignupCredits(userId: string): Promise<boolean> {
  try {
    await adjustUserAllowance({
      targetUserId: userId,
      actorUserId: null,
      delta: SIGNUP_CREDITS,
      reason: `Free plan: ${SIGNUP_CREDITS} credits at sign-up`,
      idempotencyKey: `signup:${userId}`,
    });
    return true;
  } catch {
    return false;
  }
}
