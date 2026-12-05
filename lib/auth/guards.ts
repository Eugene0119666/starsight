import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { isSameOrigin } from "../server/origin";
import { SESSION_COOKIE_NAME, resolveSessionToken, type ResolvedSession } from "./session";
import type { AuthUser } from "./types";

/**
 * Server-side authentication & authorization guards (Data Access Layer).
 *
 * Always checks the live database session + user status/role (never relies solely on cookie claims or proxy redirects).
 */

export const noStoreHeaders = { "Cache-Control": "no-store" };

/** Parse a specific cookie value from a standard Request Cookie header (works in Route Handlers & Vitest). */
export function readCookieFromRequest(req: Request, name: string): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}

/** Resolve the current session inside a Server Component / Server Action (memoized per render pass). */
export const getServerSession = cache(async (): Promise<ResolvedSession> => {
  const store = await cookies();
  const raw = store.get(SESSION_COOKIE_NAME)?.value;
  return resolveSessionToken(raw);
});

/** Require an active signed-in user for workspace Server Component pages/layouts. */
export async function requirePageUser(nextPath?: string): Promise<{ user: AuthUser; sessionId: string }> {
  const res = await getServerSession();
  if (res.status === "suspended") {
    redirect("/login?error=suspended");
  }
  if (res.status !== "ok") {
    const suffix = nextPath ? `?next=${encodeURIComponent(nextPath)}` : "";
    redirect(`/login${suffix}`);
  }
  return { user: res.user, sessionId: res.sessionId };
}

/** Require an active admin user for `/admin/*` Server Component pages/layouts. */
export async function requirePageAdmin(nextPath?: string): Promise<{ user: AuthUser; sessionId: string }> {
  const auth = await requirePageUser(nextPath);
  if (auth.user.role !== "admin") {
    redirect("/?error=admin_required");
  }
  return auth;
}

export type ApiAuthResult =
  | { ok: true; user: AuthUser; sessionId: string }
  | { ok: false; response: NextResponse };

/** Require an active signed-in user for Route Handlers. Checks same-origin on mutating methods. */
export async function requireApiUser(req: Request): Promise<ApiAuthResult> {
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method.toUpperCase()) && !isSameOrigin(req)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "cross_origin", message: "Cross-origin requests are not allowed." }, { status: 403, headers: noStoreHeaders }),
    };
  }
  const token = readCookieFromRequest(req, SESSION_COOKIE_NAME);
  const res = await resolveSessionToken(token);
  if (res.status === "suspended") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "suspended", message: "Your account has been suspended. Contact an administrator." },
        { status: 403, headers: noStoreHeaders },
      ),
    };
  }
  if (res.status !== "ok") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "unauthenticated", message: "Sign in with Google to continue." },
        { status: 401, headers: noStoreHeaders },
      ),
    };
  }
  return { ok: true, user: res.user, sessionId: res.sessionId };
}

/** Require an active admin user for Admin Route Handlers. */
export async function requireApiAdmin(req: Request): Promise<ApiAuthResult> {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth;
  if (auth.user.role !== "admin") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "forbidden", message: "Admin access is required for this action." },
        { status: 403, headers: noStoreHeaders },
      ),
    };
  }
  return auth;
}
