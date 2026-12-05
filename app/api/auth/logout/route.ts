import { NextResponse, type NextRequest } from "next/server";
import { noStoreHeaders, readCookieFromRequest } from "@/lib/auth/guards";
import { SESSION_COOKIE_NAME, clearSessionCookieOptions, resolveSessionToken, revokeSession } from "@/lib/auth/session";
import { isHttpsRequest, isSameOrigin } from "@/lib/server/origin";

/**
 * POST /api/auth/logout
 * Revokes the current database session immediately and clears the HttpOnly session cookie.
 */
export async function POST(req: NextRequest) {
  if (!isSameOrigin(req)) {
    return NextResponse.json({ error: "cross_origin" }, { status: 403, headers: noStoreHeaders });
  }
  const token = readCookieFromRequest(req, SESSION_COOKIE_NAME);
  if (token) {
    const resolved = await resolveSessionToken(token);
    if (resolved.status === "ok") {
      await revokeSession(resolved.sessionId);
    }
  }
  const res = NextResponse.json({ ok: true }, { headers: noStoreHeaders });
  res.cookies.set(SESSION_COOKIE_NAME, "", clearSessionCookieOptions(isHttpsRequest(req)));
  return res;
}
