import "server-only";
import { randomBytes } from "node:crypto";
import { db, hasDb } from "../server/db";
import { readLocalState, withLocalState, type StoredUser } from "../server/local-state";
import { revokeAllUserSessions } from "./session";
import type { AdminUserSummary, AuthUser, UserRole, UserStatus } from "./types";
import { isPlanId, type PlanId } from "../billing";

/**
 * Verified Google identity persistence, initial admin bootstrap, and admin user management.
 *
 * Security invariants:
 * - Only verified Google identities (`emailVerified === true`, non-empty `sub` & `email`) may sign up or sign in.
 * - All new accounts default to `role = 'planner'`, `status = 'active'`, and a zero-credit allocation account.
 * - Initial admin bootstrap matches ONLY server-only configured verified identity (`PROTODROP_BOOTSTRAP_ADMIN_GOOGLE_SUB`
 *   and/or `PROTODROP_BOOTSTRAP_ADMIN_EMAIL`) and ONLY when zero active admins exist in the database.
 * - No personal email is ever hard-coded and clients can never assign or escalate roles.
 * - Last-admin lockout protection prevents demoting or suspending the sole remaining active admin.
 * - Suspending a user immediately revokes all of their active sessions.
 */

export class UserAccessError extends Error {
  constructor(
    message: string,
    readonly code: "unverified_email" | "invalid_identity" | "not_found" | "last_admin" | "bad_request",
    readonly status: number,
  ) {
    super(message);
  }
}

export interface VerifiedGoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name?: string | null;
  avatarUrl?: string | null;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function parseList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

/**
 * Checks whether a cryptographically verified Google identity matches the server-only bootstrap admin configuration.
 * Never trusts unverified emails and contains zero hard-coded personal identities.
 */
export function matchesBootstrapAdminIdentity(identity: VerifiedGoogleIdentity): boolean {
  if (!identity.emailVerified) return false;
  const subs = parseList(process.env.PROTODROP_BOOTSTRAP_ADMIN_GOOGLE_SUB);
  if (subs.length > 0 && subs.includes(identity.sub.trim())) return true;
  const emails = parseList(process.env.PROTODROP_BOOTSTRAP_ADMIN_EMAIL).map(normalizeEmail);
  if (emails.length > 0 && emails.includes(normalizeEmail(identity.email))) return true;
  return false;
}

function toAuthUser(u: Pick<StoredUser, "id" | "email" | "name" | "avatarUrl" | "role" | "status" | "createdAt" | "lastLoginAt">): AuthUser {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    avatarUrl: u.avatarUrl,
    role: u.role,
    status: u.status,
    createdAt: u.createdAt,
    lastLoginAt: u.lastLoginAt,
  };
}

/** Transaction-scoped Postgres advisory lock key shared by admin bootstrap and role/status changes. */
export const ADMIN_ROLE_LOCK_NS = 1886548852;
export const ADMIN_ROLE_LOCK_KEY = 1;

/**
 * Upsert a user from a verified Google OIDC identity and guarantee their zero-default credit account exists.
 * Returns `{ user, created, bootstrappedAdmin }`.
 */
export async function upsertGoogleUser(
  identity: VerifiedGoogleIdentity,
): Promise<{ user: AuthUser; created: boolean; bootstrappedAdmin: boolean }> {
  const sub = identity.sub?.trim() ?? "";
  const email = normalizeEmail(identity.email ?? "");
  if (!sub || !email || !email.includes("@")) {
    throw new UserAccessError("Google did not return a valid account identity.", "invalid_identity", 400);
  }
  if (identity.emailVerified !== true) {
    throw new UserAccessError("Your Google email address must be verified to sign in.", "unverified_email", 403);
  }

  const displayName = (identity.name?.trim() || email.split("@")[0] || "Planner").slice(0, 120);
  const avatarUrl = identity.avatarUrl && /^https:\/\//i.test(identity.avatarUrl) ? identity.avatarUrl.slice(0, 500) : null;
  const bootstrapMatch = matchesBootstrapAdminIdentity({ ...identity, sub, email });
  const now = Date.now();

  if (hasDb()) {
    const sql = await db();
    const candidateUserId = `u_${randomBytes(12).toString("hex")}`;

    // Single Neon transaction:
    // 1. Acquire transaction advisory lock BEFORE counting active admins (fresh READ COMMITTED snapshot on statement 2).
    // 2. Atomically upsert by `google_sub`, preserving `pd_users.role` on profile refresh unless bootstrapping with 0 active admins.
    // 3. Ensure a zero-default credit account row exists for the resulting user.
    const [, upsertedRows] = await sql.transaction((txn) => [
      txn`SELECT pg_advisory_xact_lock(${ADMIN_ROLE_LOCK_NS}, ${ADMIN_ROLE_LOCK_KEY})`,
      txn`
        WITH admin_check AS (
          SELECT count(*)::int AS active_admins
          FROM pd_users
          WHERE role = 'admin' AND status = 'active'
        )
        INSERT INTO pd_users (
          id, google_sub, email, email_verified, name, avatar_url,
          role, status, workspace_seeded, created_at, updated_at, last_login_at
        )
        SELECT
          ${candidateUserId}, ${sub}, ${email}, true, ${displayName}, ${avatarUrl},
          CASE WHEN ${bootstrapMatch}::boolean AND a.active_admins = 0 THEN 'admin' ELSE 'planner' END,
          'active', false, ${now}, ${now}, ${now}
        FROM admin_check a
        ON CONFLICT (google_sub) DO UPDATE
        SET email = EXCLUDED.email,
            email_verified = true,
            name = EXCLUDED.name,
            avatar_url = EXCLUDED.avatar_url,
            role = CASE
              WHEN ${bootstrapMatch}::boolean
                AND (SELECT active_admins FROM admin_check) = 0
                AND pd_users.status = 'active'
              THEN 'admin'
              ELSE pd_users.role
            END,
            updated_at = EXCLUDED.updated_at,
            last_login_at = EXCLUDED.last_login_at
        RETURNING
          id, email, name, avatar_url, role, status, created_at, last_login_at,
          (xmax::text = '0') AS created,
          (
            ${bootstrapMatch}::boolean
            AND (SELECT active_admins FROM admin_check) = 0
            AND role = 'admin'
            AND status = 'active'
          ) AS bootstrapped_admin
      `,
      txn`
        INSERT INTO pd_credit_accounts (user_id, allowance, reserved, used, updated_at)
        SELECT id, 0, 0, 0, ${now}
        FROM pd_users
        WHERE google_sub = ${sub}
        ON CONFLICT (user_id) DO NOTHING
      `,
    ]);

    const row = (
      upsertedRows as {
        id: string;
        email: string;
        name: string;
        avatar_url: string | null;
        role: UserRole;
        status: UserStatus;
        created_at: string;
        last_login_at: string;
        created: boolean;
        bootstrapped_admin: boolean;
      }[]
    )[0];

    if (!row) {
      throw new UserAccessError("Could not persist Google user account.", "invalid_identity", 500);
    }

    return {
      created: Boolean(row.created),
      bootstrappedAdmin: Boolean(row.bootstrapped_admin),
      user: {
        id: row.id,
        email: row.email,
        name: row.name,
        avatarUrl: row.avatar_url,
        role: row.role,
        status: row.status,
        createdAt: Number(row.created_at),
        lastLoginAt: Number(row.last_login_at),
      },
    };
  }

  return withLocalState((s) => {
    const existing = Object.values(s.users).find((u) => u.googleSub === sub);
    const activeAdminCount = Object.values(s.users).filter((u) => u.role === "admin" && u.status === "active").length;

    if (existing) {
      const shouldPromote = bootstrapMatch && activeAdminCount === 0 && existing.role !== "admin" && existing.status === "active";
      existing.email = email;
      existing.emailVerified = true;
      existing.name = displayName;
      existing.avatarUrl = avatarUrl;
      if (shouldPromote) existing.role = "admin";
      existing.updatedAt = now;
      existing.lastLoginAt = now;
      if (!s.creditAccounts[existing.id]) {
        s.creditAccounts[existing.id] = { userId: existing.id, allowance: 0, reserved: 0, used: 0, updatedAt: now };
      }
      return { created: false, bootstrappedAdmin: shouldPromote, user: toAuthUser(existing) };
    }

    const userId = `u_${randomBytes(12).toString("hex")}`;
    const role: UserRole = bootstrapMatch && activeAdminCount === 0 ? "admin" : "planner";
    const createdUser: StoredUser = {
      id: userId,
      googleSub: sub,
      email,
      emailVerified: true,
      name: displayName,
      avatarUrl,
      role,
      status: "active",
      workspaceSeeded: false,
      createdAt: now,
      updatedAt: now,
      lastLoginAt: now,
    };
    s.users[userId] = createdUser;
    s.creditAccounts[userId] = { userId, allowance: 0, reserved: 0, used: 0, updatedAt: now };
    return { created: true, bootstrappedAdmin: role === "admin", user: toAuthUser(createdUser) };
  });
}

export async function getUserById(userId: string): Promise<AuthUser | null> {
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`
      SELECT id, email, name, avatar_url, role, status, created_at, last_login_at
      FROM pd_users
      WHERE id = ${userId}
    `) as {
      id: string;
      email: string;
      name: string;
      avatar_url: string | null;
      role: UserRole;
      status: UserStatus;
      created_at: string;
      last_login_at: string;
    }[];
    const r = rows[0];
    if (!r) return null;
    return {
      id: r.id,
      email: r.email,
      name: r.name,
      avatarUrl: r.avatar_url,
      role: r.role,
      status: r.status,
      createdAt: Number(r.created_at),
      lastLoginAt: Number(r.last_login_at),
    };
  }
  return readLocalState((s) => (s.users[userId] ? toAuthUser(s.users[userId]) : null));
}

export async function listUsersForAdmin(): Promise<AdminUserSummary[]> {
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`
      SELECT
        u.id,
        u.email,
        u.name,
        u.avatar_url,
        u.role,
        u.status,
        u.created_at,
        u.last_login_at,
        u.plan,
        COALESCE(c.allowance, 0) AS allowance,
        COALESCE(c.reserved, 0) AS reserved,
        COALESCE(c.used, 0) AS used,
        COALESCE(c.updated_at, u.created_at) AS credit_updated_at,
        (SELECT count(*)::int FROM pd_hi3d_jobs j WHERE j.user_id = u.id) AS job_count,
        (SELECT count(*)::int FROM pd_hi3d_jobs j WHERE j.user_id = u.id AND j.provider_status = 'ambiguous') AS ambiguous_count
      FROM pd_users u
      LEFT JOIN pd_credit_accounts c ON c.user_id = u.id
      ORDER BY u.created_at ASC
    `) as {
      id: string;
      email: string;
      name: string;
      avatar_url: string | null;
      role: UserRole;
      status: UserStatus;
      created_at: string;
      last_login_at: string;
      plan: string | null;
      allowance: number;
      reserved: number;
      used: number;
      credit_updated_at: string;
      job_count: number;
      ambiguous_count: number;
    }[];

    return rows.map((r) => {
      const allowance = Number(r.allowance);
      const reserved = Number(r.reserved);
      const used = Number(r.used);
      return {
        id: r.id,
        email: r.email,
        name: r.name,
        avatarUrl: r.avatar_url,
        role: r.role,
        status: r.status,
        createdAt: Number(r.created_at),
        lastLoginAt: Number(r.last_login_at),
        plan: isPlanId(r.plan) ? r.plan : "free",
        credits: {
          allowance,
          reserved,
          used,
          available: Math.max(0, allowance - reserved - used),
          updatedAt: Number(r.credit_updated_at),
        },
        jobCount: Number(r.job_count),
        ambiguousJobCount: Number(r.ambiguous_count),
      };
    });
  }

  return readLocalState((s) => {
    const jobs = Object.values(s.jobs);
    return Object.values(s.users)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((u) => {
        const acct = s.creditAccounts[u.id] ?? { userId: u.id, allowance: 0, reserved: 0, used: 0, updatedAt: u.createdAt };
        const userJobs = jobs.filter((j) => j.userId === u.id);
        return {
          ...toAuthUser(u),
          plan: u.plan ?? "free",
          credits: {
            allowance: acct.allowance,
            reserved: acct.reserved,
            used: acct.used,
            available: Math.max(0, acct.allowance - acct.reserved - acct.used),
            updatedAt: acct.updatedAt,
          },
          jobCount: userJobs.length,
          ambiguousJobCount: userJobs.filter((j) => j.providerStatus === "ambiguous").length,
        };
      });
  });
}

/**
 * Update a user's role and/or status as an admin.
 * Enforces last-admin lockout protection atomically and immediately revokes all active sessions on suspension.
 */
export async function updateUserAccess(input: {
  targetUserId: string;
  role?: UserRole;
  status?: UserStatus;
}): Promise<AuthUser> {
  const { targetUserId, role, status } = input;
  if (role !== undefined && role !== "planner" && role !== "admin") {
    throw new UserAccessError("Role must be planner or admin.", "bad_request", 400);
  }
  if (status !== undefined && status !== "active" && status !== "suspended") {
    throw new UserAccessError("Status must be active or suspended.", "bad_request", 400);
  }
  if (role === undefined && status === undefined) {
    throw new UserAccessError("Provide a role or status to update.", "bad_request", 400);
  }

  const now = Date.now();

  if (hasDb()) {
    const sql = await db();
    // Single Neon transaction:
    // 1. Acquire transaction advisory lock BEFORE counting active admins (serializes concurrent demotions & admin bootstrap).
    // 2. Enforce last-admin lockout protection against the fresh post-lock count and update target atomically.
    // 3. When suspending, revoke active sessions in the same transaction only if the user is now suspended.
    const [, rows] = await sql.transaction((txn) => [
      txn`SELECT pg_advisory_xact_lock(${ADMIN_ROLE_LOCK_NS}, ${ADMIN_ROLE_LOCK_KEY})`,
      txn`
        WITH target AS (
          SELECT id, role, status
          FROM pd_users
          WHERE id = ${targetUserId}
          FOR UPDATE
        ),
        active_admins AS (
          SELECT count(*)::int AS cnt
          FROM pd_users
          WHERE role = 'admin' AND status = 'active'
        ),
        updated AS (
          UPDATE pd_users u
          SET role = COALESCE(${role ?? null}::text, u.role),
              status = COALESCE(${status ?? null}::text, u.status),
              updated_at = ${now}
          FROM target t, active_admins a
          WHERE u.id = t.id
            AND NOT (
              t.role = 'admin'
              AND t.status = 'active'
              AND (COALESCE(${role ?? null}::text, t.role) <> 'admin' OR COALESCE(${status ?? null}::text, t.status) <> 'active')
              AND a.cnt <= 1
            )
          RETURNING u.id, u.email, u.name, u.avatar_url, u.role, u.status, u.created_at, u.last_login_at
        )
        SELECT
          (SELECT count(*)::int FROM target) AS target_exists,
          u.id, u.email, u.name, u.avatar_url, u.role, u.status, u.created_at, u.last_login_at
        FROM (SELECT 1) AS dummy
        LEFT JOIN updated u ON true
      `,
      ...(status === "suspended"
        ? [
            txn`
              UPDATE pd_sessions
              SET revoked_at = ${now}
              WHERE user_id = ${targetUserId}
                AND revoked_at IS NULL
                AND EXISTS (
                  SELECT 1 FROM pd_users WHERE id = ${targetUserId} AND status = 'suspended'
                )
            `,
          ]
        : []),
    ]);

    const row = (
      rows as {
        target_exists: number;
        id: string | null;
        email: string | null;
        name: string | null;
        avatar_url: string | null;
        role: UserRole | null;
        status: UserStatus | null;
        created_at: string | null;
        last_login_at: string | null;
      }[]
    )[0];

    if (!row || Number(row.target_exists) === 0) {
      throw new UserAccessError("User not found.", "not_found", 404);
    }
    if (!row.id) {
      throw new UserAccessError("Cannot demote or suspend the last active admin.", "last_admin", 409);
    }

    return {
      id: row.id,
      email: row.email!,
      name: row.name!,
      avatarUrl: row.avatar_url,
      role: row.role!,
      status: row.status!,
      createdAt: Number(row.created_at!),
      lastLoginAt: Number(row.last_login_at!),
    };
  }

  let shouldRevoke = false;
  const updated = await withLocalState((s) => {
    const target = s.users[targetUserId];
    if (!target) throw new UserAccessError("User not found.", "not_found", 404);
    const nextRole = role ?? target.role;
    const nextStatus = status ?? target.status;

    const currentlyActiveAdmin = target.role === "admin" && target.status === "active";
    const removingActiveAdmin = currentlyActiveAdmin && (nextRole !== "admin" || nextStatus !== "active");
    if (removingActiveAdmin) {
      const activeAdmins = Object.values(s.users).filter((u) => u.role === "admin" && u.status === "active").length;
      if (activeAdmins <= 1) {
        throw new UserAccessError("Cannot demote or suspend the last active admin.", "last_admin", 409);
      }
    }

    target.role = nextRole;
    target.status = nextStatus;
    target.updatedAt = now;
    shouldRevoke = nextStatus === "suspended";
    return toAuthUser(target);
  });

  if (shouldRevoke) {
    await revokeAllUserSessions(targetUserId);
  }
  return updated;
}

/** The plan an admin set for this user (free when none was set or the user is unknown). */
export async function getUserPlan(userId: string): Promise<PlanId> {
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`SELECT plan FROM pd_users WHERE id = ${userId}`) as { plan: string | null }[];
    return isPlanId(rows[0]?.plan) ? rows[0]!.plan as PlanId : "free";
  }
  return readLocalState((s) => s.users[userId]?.plan ?? "free");
}

/** Admin action: set a user's plan. Credits are added separately, through the ledger. */
export async function setUserPlan(input: { targetUserId: string; plan: unknown }): Promise<PlanId> {
  if (!isPlanId(input.plan)) throw new UserAccessError("Plan must be free, pro, max or ultra.", "bad_request", 400);
  const plan = input.plan;
  const now = Date.now();
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`UPDATE pd_users SET plan = ${plan}, updated_at = ${now} WHERE id = ${input.targetUserId} RETURNING id`) as unknown[];
    if (!rows.length) throw new UserAccessError("User not found.", "not_found", 404);
    return plan;
  }
  return withLocalState((s) => {
    const u = s.users[input.targetUserId];
    if (!u) throw new UserAccessError("User not found.", "not_found", 404);
    u.plan = plan;
    u.updatedAt = now;
    return plan;
  });
}
