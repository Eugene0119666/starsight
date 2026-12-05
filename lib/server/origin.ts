import "server-only";

/**
 * Resolve this app's public origin for OAuth redirect URIs and CSRF origin checks.
 * APP_URL takes precedence when set; otherwise falls back to proxy / Host headers.
 */
export function publicOrigin(req: Request): string {
  if (process.env.APP_URL) return new URL(process.env.APP_URL).origin;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host;
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0].trim() ?? new URL(req.url).protocol.replace(":", "");
  return `${proto}://${host}`;
}

/** Validate a post-login redirect path so open redirects (e.g. //evil.com) are never allowed. */
export function safeNextPath(raw: string | null | undefined): string {
  if (!raw) return "/";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\") || trimmed.includes("\n") || trimmed.includes("\r")) {
    return "/";
  }
  if (trimmed.startsWith("/login") || trimmed.startsWith("/api/")) return "/";
  return trimmed;
}

/**
 * Basic same-origin check for browser-initiated state-changing requests.
 * Allows requests without an Origin header (e.g. server-side calls or unit tests) while blocking cross-origin browser posts.
 */
export function isSameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    const reqOrigin = new URL(origin).origin;
    const expected = publicOrigin(req);
    if (reqOrigin === expected) return true;
    const urlOrigin = new URL(req.url).origin;
    return reqOrigin === urlOrigin;
  } catch {
    return false;
  }
}

export function isHttpsRequest(req: Request): boolean {
  if (process.env.APP_URL) {
    try {
      return new URL(process.env.APP_URL).protocol === "https:";
    } catch {
      /* fall through */
    }
  }
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0].trim();
  if (proto) return proto === "https";
  try {
    return new URL(req.url).protocol === "https:";
  } catch {
    return process.env.NODE_ENV === "production";
  }
}
