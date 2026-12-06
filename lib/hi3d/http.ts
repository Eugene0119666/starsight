import "server-only";
import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiAdmin, requireApiUser } from "../auth/guards";
import type { AuthUser } from "../auth/types";
import { QuotaError } from "../credits/server";
import { publicOrigin } from "../server/origin";
import { Hi3dError } from "./core";
import { missingStorage } from "./server";

/**
 * Shared wrappers for `/api/hi3d/*` routes:
 * - Authenticates via server-verified Google OAuth session (no shared browser admin key).
 * - Separates active planner/user endpoints from admin-only OAuth/provider-balance endpoints.
 * - Maps `Hi3dError` and `QuotaError` into clean `no-store` JSON responses.
 */

export const noStore = noStoreHeaders;
export { publicOrigin };

export const fail = (status: number, error: string, message: string) => NextResponse.json({ error, message }, { status, headers: noStore });

const HI3D_STATUS: Record<Hi3dError["code"], number> = {
  not_connected: 409,
  auth: 401,
  tool: 400,
  over_cap: 400,
  network: 502,
  bad_reply: 502,
  ambiguous: 502,
  in_progress: 409,
  forbidden: 403,
  not_found: 404,
};

async function runWithErrorMapping(run: () => Promise<Response>): Promise<Response> {
  const missing = missingStorage();
  if (missing) return fail(503, "off", `3D generation is not set up on this server (${missing} is missing). Ask the site admin.`);
  try {
    return await run();
  } catch (e) {
    if (e instanceof QuotaError) return fail(e.status, e.code, e.message);
    if (e instanceof Hi3dError) return fail(HI3D_STATUS[e.code], e.code, e.message);
    console.error("hi3d", e);
    return fail(500, "server", "Something went wrong on the server.");
  }
}

export async function guardedUser(req: Request, run: (user: AuthUser) => Promise<Response>): Promise<Response> {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  return runWithErrorMapping(() => run(auth.user));
}

export async function guardedAdmin(req: Request, run: (admin: AuthUser) => Promise<Response>): Promise<Response> {
  const auth = await requireApiAdmin(req);
  if (!auth.ok) return auth.response;
  return runWithErrorMapping(() => run(auth.user));
}
