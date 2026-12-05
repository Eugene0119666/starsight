import "server-only";
import { createHash, randomBytes } from "node:crypto";
import * as client from "openid-client";
import { kvSet, kvSweep, kvTake } from "../server/kv";
import type { VerifiedGoogleIdentity } from "./users";

/**
 * Passwordless Google OpenID Connect (OAuth 2.0 + PKCE + Nonce + ID Token signature verification)
 * implemented with the maintained, OpenID-certified `openid-client` library.
 *
 * Env (server-only):
 *   GOOGLE_CLIENT_ID
 *   GOOGLE_CLIENT_SECRET
 *
 * Callback URL to register in Google Cloud Console:
 *   <APP_URL>/api/auth/google/callback  (and http://localhost:3000/api/auth/google/callback for local dev)
 */

const GOOGLE_ISSUER = new URL("https://accounts.google.com");
const OAUTH_STATE_PREFIX = "google:oauth:";
const OAUTH_STATE_TTL_MS = 10 * 60_000;
export const GOOGLE_BINDING_COOKIE = "pd_google_oauth";

export class GoogleOAuthError extends Error {
  constructor(
    message: string,
    readonly code: "not_configured" | "invalid_state" | "expired" | "unverified_email" | "provider_error",
  ) {
    super(message);
  }
}

export function isGoogleOAuthConfigured(): boolean {
  return !!(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
}

let cachedConfig: { key: string; promise: Promise<client.Configuration> } | null = null;

async function getGoogleConfig(): Promise<client.Configuration> {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new GoogleOAuthError(
      "Google sign-in is not configured on this server. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.",
      "not_configured",
    );
  }
  const cacheKey = `${clientId}:${createHash("sha256").update(clientSecret).digest("hex").slice(0, 8)}`;
  if (!cachedConfig || cachedConfig.key !== cacheKey) {
    const promise = client.discovery(GOOGLE_ISSUER, clientId, clientSecret);
    promise.catch(() => {
      if (cachedConfig?.promise === promise) cachedConfig = null;
    });
    cachedConfig = { key: cacheKey, promise };
  }
  return cachedConfig.promise;
}

const hashBinding = (raw: string) => createHash("sha256").update(`protodrop-google-bind:${raw}`).digest("hex");

interface PendingGoogleState {
  verifier: string;
  nonce: string;
  redirectUri: string;
  nextPath: string;
  bindingHash: string;
  at: number;
}

/**
 * Start a passwordless Google sign-in / sign-up flow.
 * Persists a one-time state record bound to a browser HttpOnly cookie (preventing login-CSRF).
 */
export async function beginGoogleAuth(
  redirectUri: string,
  nextPath: string,
): Promise<{ url: string; bindingToken: string }> {
  const config = await getGoogleConfig();
  const verifier = client.randomPKCECodeVerifier();
  const codeChallenge = await client.calculatePKCECodeChallenge(verifier);
  const state = client.randomState();
  const nonce = client.randomNonce();
  const bindingToken = randomBytes(24).toString("base64url");
  const now = Date.now();

  await kvSweep(OAUTH_STATE_PREFIX, now - OAUTH_STATE_TTL_MS);
  const pending: PendingGoogleState = {
    verifier,
    nonce,
    redirectUri,
    nextPath,
    bindingHash: hashBinding(bindingToken),
    at: now,
  };
  await kvSet(`${OAUTH_STATE_PREFIX}${state}`, JSON.stringify(pending));

  const authUrl = client.buildAuthorizationUrl(config, {
    redirect_uri: redirectUri,
    scope: "openid email profile",
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    state,
    nonce,
    prompt: "select_account",
  });

  return { url: authUrl.toString(), bindingToken };
}

/**
 * Complete Google OAuth callback:
 * 1. Atomically consumes one-time state (`kvTake`) so replay is impossible.
 * 2. Verifies state TTL and browser binding cookie (prevents login-CSRF).
 * 3. Exchanges code + PKCE verifier and cryptographically validates Google ID Token signature, iss, aud, exp, nonce.
 * 4. Requires `email_verified === true` and returns the verified identity + safe `nextPath`.
 */
export async function completeGoogleAuth(
  callbackUrl: URL,
  state: string,
  bindingToken: string | null | undefined,
): Promise<{ identity: VerifiedGoogleIdentity; nextPath: string }> {
  if (!state || !bindingToken) {
    throw new GoogleOAuthError("Sign-in session could not be verified. Please try again.", "invalid_state");
  }

  // Consume state once atomically before touching Google's token endpoint
  const raw = await kvTake(`${OAUTH_STATE_PREFIX}${state}`);
  if (!raw) {
    throw new GoogleOAuthError("This sign-in link was already used or expired. Please try again.", "expired");
  }

  let pending: PendingGoogleState;
  try {
    pending = JSON.parse(raw) as PendingGoogleState;
  } catch {
    throw new GoogleOAuthError("Invalid sign-in state.", "invalid_state");
  }

  if (Date.now() - pending.at > OAUTH_STATE_TTL_MS) {
    throw new GoogleOAuthError("Your sign-in timed out. Please try again.", "expired");
  }
  if (hashBinding(bindingToken) !== pending.bindingHash) {
    throw new GoogleOAuthError("Sign-in verification failed for this browser. Please try again.", "invalid_state");
  }

  const config = await getGoogleConfig();
  let tokens: Awaited<ReturnType<typeof client.authorizationCodeGrant>>;
  try {
    tokens = await client.authorizationCodeGrant(config, callbackUrl, {
      pkceCodeVerifier: pending.verifier,
      expectedState: state,
      expectedNonce: pending.nonce,
      idTokenExpected: true,
    });
  } catch (err) {
    console.error("google oauth callback failed", err);
    throw new GoogleOAuthError("Google sign-in could not be verified. Please try again.", "provider_error");
  }

  const claims = tokens.claims();
  if (!claims || typeof claims.sub !== "string" || typeof claims.email !== "string") {
    throw new GoogleOAuthError("Google did not return a verified identity token.", "provider_error");
  }
  if (claims.email_verified !== true) {
    throw new GoogleOAuthError("Your Google email address must be verified before signing in.", "unverified_email");
  }

  return {
    identity: {
      sub: claims.sub,
      email: claims.email,
      emailVerified: true,
      name: typeof claims.name === "string" ? claims.name : null,
      avatarUrl: typeof claims.picture === "string" ? claims.picture : null,
    },
    nextPath: pending.nextPath,
  };
}
