import type { NeonQueryFunction } from "@neondatabase/serverless";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ADMIN_ROLE_LOCK_KEY,
  ADMIN_ROLE_LOCK_NS,
  UserAccessError,
  updateUserAccess,
  upsertGoogleUser,
} from "@/lib/auth/users";
import type { UserRole, UserStatus } from "@/lib/auth/types";
import { setDbForTests } from "@/lib/server/db";

interface MockUserRow {
  id: string;
  google_sub: string;
  email: string;
  email_verified: boolean;
  name: string;
  avatar_url: string | null;
  role: UserRole;
  status: UserStatus;
  workspace_seeded: boolean;
  created_at: string;
  updated_at: string;
  last_login_at: string;
}

interface MockCreditRow {
  user_id: string;
  allowance: number;
  reserved: number;
  used: number;
  updated_at: string;
}

interface MockSessionRow {
  id: string;
  user_id: string;
  revoked_at: string | null;
}

interface CapturedQuery {
  sql: string;
  params: unknown[];
}

/**
 * Transactional in-memory Postgres simulator for Neon `sql.transaction(...)`:
 * - Enforces real async mutual exclusion on `pg_advisory_xact_lock(ns, key)` held until transaction commit.
 * - Inserts deliberate async ticks inside transactions so any unlocked race would interleave and fail.
 * - Records every transaction's statement order so tests can assert the lock is acquired BEFORE any counts.
 */
function createMockNeonDb(delayMs = 15) {
  const users = new Map<string, MockUserRow>(); // keyed by id
  const creditAccounts = new Map<string, MockCreditRow>();
  const sessions = new Map<string, MockSessionRow>();
  const txLogs: { queries: CapturedQuery[] }[] = [];

  // Real async lock chains keyed by `${ns}:${key}`
  const lockChains = new Map<string, Promise<void>>();

  const acquireAdvisoryLock = async (lockKey: string): Promise<() => void> => {
    const prev = lockChains.get(lockKey) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => next);
    lockChains.set(lockKey, tail);
    await prev;
    return () => {
      release();
      if (lockChains.get(lockKey) === tail) lockChains.delete(lockKey);
    };
  };

  const makeTag = (strings: TemplateStringsArray, ...params: unknown[]) => {
    let sql = strings[0] ?? "";
    for (let i = 0; i < params.length; i++) {
      sql += `$${i + 1}${strings[i + 1] ?? ""}`;
    }
    return { sql: sql.replace(/\s+/g, " ").trim(), params };
  };

  const countActiveAdmins = () =>
    [...users.values()].filter((u) => u.role === "admin" && u.status === "active").length;

  const execStatement = async (q: CapturedQuery, heldLocks: (() => void)[]): Promise<unknown[]> => {
    // 1. Transaction advisory lock
    if (/^SELECT pg_advisory_xact_lock\(/i.test(q.sql)) {
      const key = `${String(q.params[0])}:${String(q.params[1])}`;
      const release = await acquireAdvisoryLock(key);
      heldLocks.push(release);
      return [{ pg_advisory_xact_lock: "" }];
    }

    // Artificial async delay to expose any missing lock between count and write
    await new Promise((r) => setTimeout(r, delayMs));

    // 2. Atomic Google subject upsert (INSERT ... ON CONFLICT (google_sub) DO UPDATE)
    if (q.sql.includes("INSERT INTO pd_users") && q.sql.includes("ON CONFLICT (google_sub) DO UPDATE")) {
      // Params order in upsertGoogleUser:
      // 0: candidateUserId, 1: sub, 2: email, 3: displayName, 4: avatarUrl,
      // 5: bootstrapMatch, 6: now, 7: now, 8: now, 9: bootstrapMatch, 10: bootstrapMatch
      const candidateUserId = String(q.params[0]);
      const sub = String(q.params[1]);
      const email = String(q.params[2]);
      const displayName = String(q.params[3]);
      const avatarUrl = (q.params[4] as string | null) ?? null;
      const bootstrapMatch = Boolean(q.params[5]);
      const now = String(q.params[6]);

      const activeAdmins = countActiveAdmins();
      const existing = [...users.values()].find((u) => u.google_sub === sub);

      if (existing) {
        existing.email = email;
        existing.email_verified = true;
        existing.name = displayName;
        existing.avatar_url = avatarUrl;
        // Mirrors SQL: CASE WHEN bootstrapMatch AND active_admins = 0 AND pd_users.status = 'active' THEN 'admin' ELSE pd_users.role END
        const nextRole: UserRole =
          bootstrapMatch && activeAdmins === 0 && existing.status === "active" ? "admin" : existing.role;
        existing.role = nextRole;
        existing.updated_at = now;
        existing.last_login_at = now;
        return [
          {
            id: existing.id,
            email: existing.email,
            name: existing.name,
            avatar_url: existing.avatar_url,
            role: existing.role,
            status: existing.status,
            created_at: existing.created_at,
            last_login_at: existing.last_login_at,
            created: false,
            bootstrapped_admin: bootstrapMatch && activeAdmins === 0 && existing.role === "admin" && existing.status === "active",
          },
        ];
      }

      const role: UserRole = bootstrapMatch && activeAdmins === 0 ? "admin" : "planner";
      const row: MockUserRow = {
        id: candidateUserId,
        google_sub: sub,
        email,
        email_verified: true,
        name: displayName,
        avatar_url: avatarUrl,
        role,
        status: "active",
        workspace_seeded: false,
        created_at: now,
        updated_at: now,
        last_login_at: now,
      };
      users.set(row.id, row);
      return [
        {
          id: row.id,
          email: row.email,
          name: row.name,
          avatar_url: row.avatar_url,
          role: row.role,
          status: row.status,
          created_at: row.created_at,
          last_login_at: row.last_login_at,
          created: true,
          bootstrapped_admin: bootstrapMatch && activeAdmins === 0 && row.role === "admin" && row.status === "active",
        },
      ];
    }

    // 3. Zero-default credit account creation
    if (q.sql.includes("INSERT INTO pd_credit_accounts") && q.sql.includes("WHERE google_sub =")) {
      const now = String(q.params[0]);
      const sub = String(q.params[1]);
      const u = [...users.values()].find((row) => row.google_sub === sub);
      if (u && !creditAccounts.has(u.id)) {
        creditAccounts.set(u.id, { user_id: u.id, allowance: 0, reserved: 0, used: 0, updated_at: now });
      }
      return [];
    }

    // 4. Atomic role/status update with last-admin lockout check
    if (q.sql.includes("UPDATE pd_users u") && q.sql.includes("active_admins")) {
      // Params: 0: targetUserId, 1: role, 2: status, 3: now, 4: role, 5: status
      const targetUserId = String(q.params[0]);
      const nextRoleParam = (q.params[1] as UserRole | null) ?? null;
      const nextStatusParam = (q.params[2] as UserStatus | null) ?? null;
      const now = String(q.params[3]);

      const target = users.get(targetUserId);
      if (!target) {
        return [{ target_exists: 0, id: null, email: null, name: null, avatar_url: null, role: null, status: null, created_at: null, last_login_at: null }];
      }

      const activeAdmins = countActiveAdmins();
      const resolvedRole = nextRoleParam ?? target.role;
      const resolvedStatus = nextStatusParam ?? target.status;
      const removesLastAdmin =
        target.role === "admin" &&
        target.status === "active" &&
        (resolvedRole !== "admin" || resolvedStatus !== "active") &&
        activeAdmins <= 1;

      if (removesLastAdmin) {
        return [{ target_exists: 1, id: null, email: null, name: null, avatar_url: null, role: null, status: null, created_at: null, last_login_at: null }];
      }

      target.role = resolvedRole;
      target.status = resolvedStatus;
      target.updated_at = now;

      return [
        {
          target_exists: 1,
          id: target.id,
          email: target.email,
          name: target.name,
          avatar_url: target.avatar_url,
          role: target.role,
          status: target.status,
          created_at: target.created_at,
          last_login_at: target.last_login_at,
        },
      ];
    }

    // 5. Same-transaction session revocation on suspension
    if (q.sql.includes("UPDATE pd_sessions") && q.sql.includes("SET revoked_at =")) {
      const now = String(q.params[0]);
      const targetUserId = String(q.params[1]);
      const target = users.get(targetUserId);
      if (target && target.status === "suspended") {
        for (const s of sessions.values()) {
          if (s.user_id === targetUserId && s.revoked_at === null) s.revoked_at = now;
        }
      }
      return [];
    }

    throw new Error(`Unexpected SQL in mock Neon DB: ${q.sql}`);
  };

  const sqlFn = ((strings: TemplateStringsArray, ...params: unknown[]) => {
    const q = makeTag(strings, ...params);
    return execStatement(q, []);
  }) as unknown as NeonQueryFunction<false, false>;

  type TxnInput = ((txn: unknown) => { __captured: CapturedQuery }[]) | { __captured: CapturedQuery }[];
  (sqlFn as unknown as { transaction: (queriesOrFn: TxnInput) => Promise<unknown[][]> }).transaction = async (
    queriesOrFn: TxnInput,
  ) => {
    const txnTag = (strings: TemplateStringsArray, ...params: unknown[]) => ({
      __captured: makeTag(strings, ...params),
    });
    const rawList = typeof queriesOrFn === "function" ? queriesOrFn(txnTag) : queriesOrFn;
    const queries = rawList.map((item) => item.__captured);
    txLogs.push({ queries });

    const heldLocks: (() => void)[] = [];
    const results: unknown[][] = [];
    try {
      for (const q of queries) {
        results.push(await execStatement(q, heldLocks));
      }
      return results;
    } finally {
      for (const rel of heldLocks.reverse()) rel();
    }
  };

  return { sql: sqlFn, users, creditAccounts, sessions, txLogs };
}

describe("Neon transaction serialization & atomic Google subject upsert", () => {
  beforeEach(() => {
    delete process.env.PROTODROP_BOOTSTRAP_ADMIN_EMAIL;
    delete process.env.PROTODROP_BOOTSTRAP_ADMIN_GOOGLE_SUB;
    setDbForTests(null);
  });

  afterEach(() => {
    setDbForTests(null);
    delete process.env.PROTODROP_BOOTSTRAP_ADMIN_EMAIL;
    delete process.env.PROTODROP_BOOTSTRAP_ADMIN_GOOGLE_SUB;
  });

  it("serializes concurrent admin bootstrap sign-ins with a transaction lock acquired before counting active admins", async () => {
    const mock = createMockNeonDb(20);
    setDbForTests(mock.sql);
    process.env.PROTODROP_BOOTSTRAP_ADMIN_EMAIL = "founder1@example.com,founder2@example.com";

    const [r1, r2] = await Promise.all([
      upsertGoogleUser({ sub: "sub-founder-1", email: "founder1@example.com", emailVerified: true, name: "Founder 1" }),
      upsertGoogleUser({ sub: "sub-founder-2", email: "founder2@example.com", emailVerified: true, name: "Founder 2" }),
    ]);

    // Both transactions MUST acquire the shared advisory lock as Statement 0 BEFORE counting active admins
    expect(mock.txLogs).toHaveLength(2);
    for (const tx of mock.txLogs) {
      expect(tx.queries[0].sql).toMatch(/^SELECT pg_advisory_xact_lock\(/i);
      expect(tx.queries[0].params).toEqual([ADMIN_ROLE_LOCK_NS, ADMIN_ROLE_LOCK_KEY]);
      expect(tx.queries[1].sql).toContain("count(*)::int AS active_admins");
      expect(tx.queries[1].sql).toContain("ON CONFLICT (google_sub) DO UPDATE");
    }

    // Exactly ONE founder bootstraps as admin; the second sees active_admins = 1 and stays planner
    const admins = [r1, r2].filter((r) => r.user.role === "admin");
    const planners = [r1, r2].filter((r) => r.user.role === "planner");
    expect(admins).toHaveLength(1);
    expect(admins[0].bootstrappedAdmin).toBe(true);
    expect(planners).toHaveLength(1);
    expect(planners[0].bootstrappedAdmin).toBe(false);
    expect(mock.creditAccounts.size).toBe(2);
  });

  it("uses atomic google_sub upsert on concurrent duplicate logins and preserves live role during profile refresh", async () => {
    const mock = createMockNeonDb(15);
    setDbForTests(mock.sql);

    // Concurrent first-time sign-ins for the exact same Google subject -> zero duplicate errors
    const [first, second] = await Promise.all([
      upsertGoogleUser({ sub: "sub-same-user", email: "planner@example.com", emailVerified: true, name: "Initial Name" }),
      upsertGoogleUser({ sub: "sub-same-user", email: "planner@example.com", emailVerified: true, name: "Refreshed Name" }),
    ]);
    expect(first.user.id).toBe(second.user.id);
    expect([first.created, second.created].sort()).toEqual([false, true]);
    expect(mock.users.size).toBe(1);
    expect(mock.creditAccounts.size).toBe(1);

    // Seed an existing admin so profile refresh doesn't trigger bootstrap
    process.env.PROTODROP_BOOTSTRAP_ADMIN_EMAIL = "root@example.com";
    await upsertGoogleUser({ sub: "sub-root", email: "root@example.com", emailVerified: true, name: "Root" });
    delete process.env.PROTODROP_BOOTSTRAP_ADMIN_EMAIL;

    // Concurrently promote planner to admin AND refresh their Google profile -> role MUST stay 'admin'
    const [promoted, refreshed] = await Promise.all([
      updateUserAccess({ targetUserId: first.user.id, role: "admin" }),
      upsertGoogleUser({
        sub: "sub-same-user",
        email: "planner@example.com",
        emailVerified: true,
        name: "Updated Profile Name",
        avatarUrl: "https://example.com/avatar.png",
      }),
    ]);

    expect(promoted.role).toBe("admin");
    const stored = mock.users.get(first.user.id)!;
    expect(stored.role).toBe("admin");
    expect(stored.name).toBe("Updated Profile Name");
    expect(stored.avatar_url).toBe("https://example.com/avatar.png");
    expect(refreshed.created).toBe(false);

    // Subsequent profile refresh keeps 'admin' role intact without ever passing stale role
    const laterRefresh = await upsertGoogleUser({
      sub: "sub-same-user",
      email: "planner-new@example.com",
      emailVerified: true,
      name: "Still Admin",
    });
    expect(laterRefresh.user.role).toBe("admin");
    expect(laterRefresh.user.email).toBe("planner-new@example.com");
    expect(laterRefresh.bootstrappedAdmin).toBe(false);

    // Verify the SQL explicitly preserves pd_users.role on conflict
    const upsertTx = mock.txLogs.at(-1)!;
    expect(upsertTx.queries[1].sql).toContain("ELSE pd_users.role");
  });

  it("serializes concurrent demotion/suspension of the last two active admins so at least one active admin always remains", async () => {
    const mock = createMockNeonDb(25);
    setDbForTests(mock.sql);

    process.env.PROTODROP_BOOTSTRAP_ADMIN_EMAIL = "admin1@example.com";
    const { user: admin1 } = await upsertGoogleUser({ sub: "sub-a1", email: "admin1@example.com", emailVerified: true, name: "Admin 1" });
    delete process.env.PROTODROP_BOOTSTRAP_ADMIN_EMAIL;
    const { user: admin2 } = await upsertGoogleUser({ sub: "sub-a2", email: "admin2@example.com", emailVerified: true, name: "Admin 2" });
    await updateUserAccess({ targetUserId: admin2.id, role: "admin" });

    // Seed active sessions for both admins
    mock.sessions.set("s1", { id: "s1", user_id: admin1.id, revoked_at: null });
    mock.sessions.set("s2", { id: "s2", user_id: admin2.id, revoked_at: null });
    mock.txLogs.length = 0;

    // Race demoting admin1 AND suspending admin2 at the exact same time
    const results = await Promise.allSettled([
      updateUserAccess({ targetUserId: admin1.id, role: "planner" }),
      updateUserAccess({ targetUserId: admin2.id, status: "suspended" }),
    ]);

    // Both role-change transactions acquired the exact same advisory lock BEFORE counting active admins
    expect(mock.txLogs).toHaveLength(2);
    for (const tx of mock.txLogs) {
      expect(tx.queries[0].sql).toMatch(/^SELECT pg_advisory_xact_lock\(/i);
      expect(tx.queries[0].params).toEqual([ADMIN_ROLE_LOCK_NS, ADMIN_ROLE_LOCK_KEY]);
      expect(tx.queries[1].sql).toContain("active_admins AS");
    }

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(UserAccessError);
    expect((rejected[0].reason as UserAccessError).code).toBe("last_admin");
    expect((rejected[0].reason as UserAccessError).status).toBe(409);

    // Exactly 1 active admin MUST remain, and the remaining active admin's session MUST NOT be revoked
    const activeAdmins = [...mock.users.values()].filter((u) => u.role === "admin" && u.status === "active");
    expect(activeAdmins).toHaveLength(1);
    const survivorSession = [...mock.sessions.values()].find((s) => s.user_id === activeAdmins[0].id)!;
    expect(survivorSession.revoked_at).toBeNull();
  });

  it("serializes concurrent admin demotion and bootstrap login on the same transaction lock without leaving zero admins or duplicating bootstrap", async () => {
    const mock = createMockNeonDb(20);
    setDbForTests(mock.sql);

    process.env.PROTODROP_BOOTSTRAP_ADMIN_EMAIL = "sole@example.com";
    const { user: soleAdmin } = await upsertGoogleUser({ sub: "sub-sole", email: "sole@example.com", emailVerified: true, name: "Sole Admin" });
    // Now configure a second candidate bootstrap email while soleAdmin is still the only active admin
    process.env.PROTODROP_BOOTSTRAP_ADMIN_EMAIL = "candidate@example.com";
    mock.txLogs.length = 0;

    // Race attempting to demote soleAdmin (must fail with last_admin) AND signing in candidate concurrently
    const [demoteResult, candidateResult] = await Promise.allSettled([
      updateUserAccess({ targetUserId: soleAdmin.id, role: "planner" }),
      upsertGoogleUser({ sub: "sub-candidate", email: "candidate@example.com", emailVerified: true, name: "Candidate" }),
    ]);

    expect(mock.txLogs).toHaveLength(2);
    for (const tx of mock.txLogs) {
      expect(tx.queries[0].sql).toMatch(/^SELECT pg_advisory_xact_lock\(/i);
      expect(tx.queries[0].params).toEqual([ADMIN_ROLE_LOCK_NS, ADMIN_ROLE_LOCK_KEY]);
    }
    expect(demoteResult.status).toBe("rejected");
    expect((demoteResult as PromiseRejectedResult).reason).toBeInstanceOf(UserAccessError);
    expect(((demoteResult as PromiseRejectedResult).reason as UserAccessError).code).toBe("last_admin");

    expect(candidateResult.status).toBe("fulfilled");
    expect((candidateResult as PromiseFulfilledResult<Awaited<ReturnType<typeof upsertGoogleUser>>>).value.user.role).toBe("planner");
    expect((candidateResult as PromiseFulfilledResult<Awaited<ReturnType<typeof upsertGoogleUser>>>).value.bootstrappedAdmin).toBe(false);
  });
});
