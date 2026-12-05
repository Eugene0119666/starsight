import { SignJWT, jwtVerify } from "jose";

/**
 * Lightweight JWT signing/verification for the session cookie.
 * Kept free of DB and `server-only` imports so Next.js 16 `proxy.ts` can verify cookies optimistically.
 */

export const SESSION_COOKIE_NAME = "pd_session";
export const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const SESSION_ISSUER = "protodrop";
const SESSION_AUDIENCE = "protodrop:session";
const DEV_FALLBACK_SECRET = "protodrop-local-dev-session-secret-do-not-use-in-prod";

function sessionSecretKey(): Uint8Array {
  const secret = process.env.SESSION_SECRET;
  if (secret && secret.length >= 16) return new TextEncoder().encode(secret);
  if (process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET (16+ characters) must be configured in production.");
  }
  return new TextEncoder().encode(DEV_FALLBACK_SECRET);
}

export function hasSessionSecret(): boolean {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) return true;
  return process.env.NODE_ENV !== "production";
}

export interface SessionJwtPayload {
  sid: string;
  tok: string;
}

export async function signSessionJwt(payload: SessionJwtPayload, expiresAtMs: number): Promise<string> {
  return new SignJWT({ sid: payload.sid, tok: payload.tok })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(SESSION_ISSUER)
    .setAudience(SESSION_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(Math.floor(expiresAtMs / 1000))
    .sign(sessionSecretKey());
}

/** Fast signature + expiry check for optimistic route guards (`proxy.ts`). Does not check DB revocation or suspension. */
export async function verifySessionCookieOptimistic(cookieValue: string | undefined | null): Promise<SessionJwtPayload | null> {
  if (!cookieValue) return null;
  try {
    const { payload } = await jwtVerify(cookieValue, sessionSecretKey(), {
      algorithms: ["HS256"],
      issuer: SESSION_ISSUER,
      audience: SESSION_AUDIENCE,
    });
    if (typeof payload.sid !== "string" || typeof payload.tok !== "string") return null;
    return { sid: payload.sid, tok: payload.tok };
  } catch {
    return null;
  }
}
