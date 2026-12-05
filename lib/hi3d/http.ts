import { NextResponse } from "next/server";
import { Hi3dError } from "./core";
import { allowed, enabled, missingStorage } from "./server";

/** Shared by the /api/hi3d routes: the admin-key check, and Hi3D errors turned into plain JSON answers. */

export const noStore = { "Cache-Control": "no-store" };

export const fail = (status: number, error: string, message: string) => NextResponse.json({ error, message }, { status, headers: noStore });

const STATUS: Record<Hi3dError["code"], number> = { not_connected: 409, auth: 401, tool: 400, over_cap: 400, network: 502, bad_reply: 502 };

export async function guarded(req: Request, run: () => Promise<Response>): Promise<Response> {
  if (!enabled()) return fail(403, "off", "Hi3D is off on this server. Set HI3D_ADMIN_KEY (16 characters or more) and restart.");
  if (!allowed(req)) return fail(403, "key", "Type the admin key on the Assets page to use Hi3D from this browser.");
  const missing = missingStorage();
  if (missing) return fail(503, "off", `Hi3D needs ${missing} on Vercel. Add the Neon database and a public Blob store to the project.`);
  try {
    return await run();
  } catch (e) {
    if (e instanceof Hi3dError) return fail(STATUS[e.code], e.code, e.message);
    console.error("hi3d", e);
    return fail(500, "server", "Something went wrong on the server.");
  }
}

/** This app's public address, for Hi3D's sign-in to send the planner back to. APP_URL wins when set. */
export function publicOrigin(req: Request): string {
  if (process.env.APP_URL) return new URL(process.env.APP_URL).origin;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host;
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0].trim() ?? new URL(req.url).protocol.replace(":", "");
  return `${proto}://${host}`;
}
