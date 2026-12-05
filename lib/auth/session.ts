import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { db, hasDb } from "../server/db";
import { readLocalState, withLocalState } from "../server/local-state";
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  hasSessionSecret,
  signSessionJwt,
  verifySessionCookieOptimistic,
  type SessionJwtPayload,
} from "./cookie";
import type { AuthUser, UserRole, UserStatus } from "./types";

/**
 * Signed + database-backed session management using `jose`.
 *
 * - Browser stores an HttpOnly, SameSite=Lax, Secure (on HTTPS/prod) cookie (`pd_session`) containing a signed HS256 JWT
 *   holding only `{ sid, tok }` (no mutable role claims or PII).
 * - `verifySessionCookieOptimistic` validates the JWT signature and expiry without hitting the DB (used in Next.js `proxy.ts`).
 * - `resolveSessionToken` verifies the JWT AND checks the live `pd_sessions` + `pd_users` tables so sign-out, suspension,
 *   and role changes take effect immediately on the very next request.
 */

export { SESSION_COOKIE_NAME, SESSION_TTL_MS, hasSessionSecret, signSessionJwt, verifySessionCookieOptimistic, type SessionJwtPayload };

const hashToken = (tok: string) => createHash("sha256").update(`protodrop-session:${tok}`).digest("hex");

export interface CreatedSession {
  sessionId: string;
  cookieValue: string;
  expiresAt: number;
}

export async function createSession(userId: string): Promise<CreatedSession> {
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  const sessionId = `s_${randomBytes(16).toString("hex")}`;
  const rawTok = randomBytes(32).toString("base64url");
  const tokenHash = hashToken(rawTok);

  if (hasDb()) {
    const sql = await db();
    await sql`INSERT INTO pd_sessions (id, user_id, token_hash, created_at, expires_at, last_seen_at, revoked_at)
              VALUES (${sessionId}, ${userId}, ${tokenHash}, ${now}, ${expiresAt}, ${now}, NULL)`;
  } else {
    await withLocalState((s) => {
      s.sessions[sessionId] = {
        id: sessionId,
        userId,
        tokenHash,
        createdAt: now,
        expiresAt,
        lastSeenAt: now,
        revokedAt: null,
      };
    });
  }

  const cookieValue = await signSessionJwt({ sid: sessionId, tok: rawTok }, expiresAt);
  return { sessionId, cookieValue, expiresAt };
}

export type ResolvedSession =
  | { status: "ok"; sessionId: string; user: AuthUser }
  | { status: "suspended"; userId: string }
  | { status: "invalid" };

/** Full server-side verification against live session & user records. */
export async function resolveSessionToken(cookieValue: string | undefined | null): Promise<ResolvedSession> {
  const jwt = await verifySessionCookieOptimistic(cookieValue);
  if (!jwt) return { status: "invalid" };
  const expectedHash = hashToken(jwt.tok);
  const now = Date.now();

  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`
      SELECT
        s.id AS session_id,
        s.token_hash,
        s.expires_at,
        s.revoked_at,
        u.id AS user_id,
        u.email,
        u.name,
        u.avatar_url,
        u.role,
        u.status,
        u.created_at,
        u.last_login_at
      FROM pd_sessions s
      JOIN pd_users u ON u.id = s.user_id
      WHERE s.id = ${jwt.sid}
    `) as {
      session_id: string;
      token_hash: string;
      expires_at: string;
      revoked_at: string | null;
      user_id: string;
      email: string;
      name: string;
      avatar_url: string | null;
      role: UserRole;
      status: UserStatus;
      created_at: string;
      last_login_at: string;
    }[];

    const row = rows[0];
    if (!row) return { status: "invalid" };
    if (row.token_hash !== expectedHash) return { status: "invalid" };
    if (row.status === "suspended") return { status: "suspended", userId: row.user_id };
    if (row.revoked_at !== null) return { status: "invalid" };
    if (Number(row.expires_at) <= now) return { status: "invalid" };

    return {
      status: "ok",
      sessionId: row.session_id,
      user: {
        id: row.user_id,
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

  return readLocalState((s) => {
    const sess = s.sessions[jwt.sid];
    if (!sess || sess.tokenHash !== expectedHash) return { status: "invalid" as const };
    const u = s.users[sess.userId];
    if (!u) return { status: "invalid" as const };
    if (u.status === "suspended") return { status: "suspended" as const, userId: u.id };
    if (sess.revokedAt !== null || sess.expiresAt <= now) return { status: "invalid" as const };
    return {
      status: "ok" as const,
      sessionId: sess.id,
      user: {
        id: u.id,
        email: u.email,
        name: u.name,
        avatarUrl: u.avatarUrl,
        role: u.role,
        status: u.status,
        createdAt: u.createdAt,
        lastLoginAt: u.lastLoginAt,
      },
    };
  });
}

export async function revokeSession(sessionId: string): Promise<void> {
  const now = Date.now();
  if (hasDb()) {
    const sql = await db();
    await sql`UPDATE pd_sessions SET revoked_at = ${now} WHERE id = ${sessionId} AND revoked_at IS NULL`;
    return;
  }
  await withLocalState((s) => {
    const sess = s.sessions[sessionId];
    if (sess && sess.revokedAt === null) sess.revokedAt = now;
  });
}

export async function revokeAllUserSessions(userId: string): Promise<void> {
  const now = Date.now();
  if (hasDb()) {
    const sql = await db();
    await sql`UPDATE pd_sessions SET revoked_at = ${now} WHERE user_id = ${userId} AND revoked_at IS NULL`;
    return;
  }
  await withLocalState((s) => {
    for (const sess of Object.values(s.sessions)) {
      if (sess.userId === userId && sess.revokedAt === null) sess.revokedAt = now;
    }
  });
}

export function sessionCookieOptions(expiresAt: number, secure: boolean) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure,
    path: "/",
    expires: new Date(expiresAt),
  };
}

export function clearSessionCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure,
    path: "/",
    expires: new Date(0),
    maxAge: 0,
  };
}
