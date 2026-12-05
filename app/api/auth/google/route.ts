import { NextResponse, type NextRequest } from "next/server";
import { GOOGLE_BINDING_COOKIE, GoogleOAuthError, beginGoogleAuth, isGoogleOAuthConfigured } from "@/lib/auth/google";
import { isHttpsRequest, publicOrigin, safeNextPath } from "@/lib/server/origin";

/**
 * GET /api/auth/google?next=/events
 * Initiates passwordless Continue with Google (OIDC + PKCE + state + nonce + browser binding cookie).
 */
export async function GET(req: NextRequest) {
  const origin = publicOrigin(req);
  const nextPath = safeNextPath(req.nextUrl.searchParams.get("next"));

  if (!isGoogleOAuthConfigured()) {
    const login = new URL("/login", origin);
    login.searchParams.set("error", "oauth_not_configured");
    return NextResponse.redirect(login);
  }

  try {
    const redirectUri = `${origin}/api/auth/google/callback`;
    const { url, bindingToken } = await beginGoogleAuth(redirectUri, nextPath);
    const res = NextResponse.redirect(url);
    res.cookies.set(GOOGLE_BINDING_COOKIE, bindingToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: isHttpsRequest(req),
      path: "/api/auth/google/callback",
      maxAge: 600,
    });
    res.headers.set("Cache-Control", "no-store");
    return res;
  } catch (err) {
    const login = new URL("/login", origin);
    login.searchParams.set("error", err instanceof GoogleOAuthError ? err.code : "provider_error");
    return NextResponse.redirect(login);
  }
}
