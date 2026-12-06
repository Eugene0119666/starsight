import { NextResponse, type NextRequest } from "next/server";
import { GOOGLE_BINDING_COOKIE, GoogleOAuthError, completeGoogleAuth } from "@/lib/auth/google";
import { SESSION_COOKIE_NAME, clearSessionCookieOptions, createSession, sessionCookieOptions } from "@/lib/auth/session";
import { UserAccessError, upsertGoogleUser } from "@/lib/auth/users";
import { grantSignupCredits } from "@/lib/credits/server";
import { isHttpsRequest, publicOrigin, safeNextPath } from "@/lib/server/origin";

/**
 * GET /api/auth/google/callback
 * Verifies Google OIDC ID token, upserts the verified user (with server-only bootstrap admin check),
 * refuses suspended accounts, creates a revocable DB session, and sets the HttpOnly signed cookie.
 */
export async function GET(req: NextRequest) {
  const origin = publicOrigin(req);
  const secure = isHttpsRequest(req);
  const q = req.nextUrl.searchParams;

  const failRedirect = (code: string) => {
    const login = new URL("/login", origin);
    login.searchParams.set("error", code);
    const res = NextResponse.redirect(login);
    res.cookies.set(GOOGLE_BINDING_COOKIE, "", {
      httpOnly: true,
      sameSite: "lax",
      secure,
      path: "/api/auth/google/callback",
      maxAge: 0,
    });
    res.headers.set("Cache-Control", "no-store");
    return res;
  };

  if (q.get("error")) {
    return failRedirect(q.get("error") === "access_denied" ? "cancelled" : "provider_error");
  }

  const state = q.get("state") ?? "";
  const bindingToken = req.cookies.get(GOOGLE_BINDING_COOKIE)?.value;

  try {
    const callbackUrl = new URL(`/api/auth/google/callback${req.nextUrl.search}`, origin);
    const { identity, nextPath } = await completeGoogleAuth(callbackUrl, state, bindingToken);
    const { user, created } = await upsertGoogleUser(identity);
    // A new planner starts on the Free plan with its one-time credits.
    if (created && user.role === "planner" && user.status === "active") await grantSignupCredits(user.id);

    if (user.status === "suspended") {
      const res = failRedirect("suspended");
      res.cookies.set(SESSION_COOKIE_NAME, "", clearSessionCookieOptions(secure));
      return res;
    }

    const session = await createSession(user.id);
    const dest = new URL(safeNextPath(nextPath), origin);
    const res = NextResponse.redirect(dest);
    res.cookies.set(SESSION_COOKIE_NAME, session.cookieValue, sessionCookieOptions(session.expiresAt, secure));
    res.cookies.set(GOOGLE_BINDING_COOKIE, "", {
      httpOnly: true,
      sameSite: "lax",
      secure,
      path: "/api/auth/google/callback",
      maxAge: 0,
    });
    res.headers.set("Cache-Control", "no-store");
    return res;
  } catch (err) {
    if (err instanceof GoogleOAuthError) return failRedirect(err.code);
    if (err instanceof UserAccessError) return failRedirect(err.code);
    console.error("auth callback error", err);
    return failRedirect("provider_error");
  }
}
