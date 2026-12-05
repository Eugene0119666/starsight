import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE_NAME, verifySessionCookieOptimistic } from "@/lib/auth/cookie";

/**
 * Next.js 16 Proxy: optimistic session guard for protected workspace and admin routes.
 *
 * Public routes (`/login`, `/e/*` guest proposals, static assets, and `/api/*`) pass through here.
 * Authoritative live DB session, suspension, role, and resource ownership checks are enforced in
 * Server Components and every Route Handler via `lib/auth/guards.ts`.
 */

const PUBLIC_PREFIXES = ["/login", "/e/", "/api/", "/_next/", "/models/", "/venues/"];
const PUBLIC_EXACT = new Set(["/login", "/privacy", "/terms", "/favicon.ico", "/robots.txt"]);

export async function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (PUBLIC_EXACT.has(pathname) || PUBLIC_PREFIXES.some((p) => pathname.startsWith(p))) {
    return NextResponse.next();
  }

  const cookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const valid = await verifySessionCookieOptimistic(cookie);
  if (!valid) {
    const login = new URL("/login", req.url);
    const target = `${pathname}${search}`;
    if (target && target !== "/") login.searchParams.set("next", target);
    return NextResponse.redirect(login);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon\\.ico|.*\\.(?:svg|png|jpg|jpeg|webp|gif|ico|glb)$).*)"],
};
