import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiAdmin } from "@/lib/auth/guards";
import { UserAccessError, updateUserAccess } from "@/lib/auth/users";
import type { UserRole, UserStatus } from "@/lib/auth/types";

type Ctx = { params: Promise<{ id: string }> };

/**
 * PATCH /api/admin/users/[id]
 * Admin-only: change a user's role (`planner` | `admin`) or status (`active` | `suspended`).
 * Enforces last-admin protection and revokes all active sessions immediately when suspending a user.
 */
export async function PATCH(req: Request, ctx: Ctx) {
  const auth = await requireApiAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { role?: unknown; status?: unknown } | null;
  const role = body?.role === undefined ? undefined : (body.role as UserRole);
  const status = body?.status === undefined ? undefined : (body.status as UserStatus);

  try {
    const user = await updateUserAccess({ targetUserId: id, role, status });
    return NextResponse.json({ ok: true, user }, { headers: noStoreHeaders });
  } catch (e) {
    if (e instanceof UserAccessError) {
      return NextResponse.json({ error: e.code, message: e.message }, { status: e.status, headers: noStoreHeaders });
    }
    throw e;
  }
}
