import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiAdmin } from "@/lib/auth/guards";
import { QuotaError, adjustUserAllowance } from "@/lib/credits/server";

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST /api/admin/users/[id]/credits
 * Admin-only: grant (`delta > 0`) or reduce (`delta < 0`) a user's internal Starsight credit allowance.
 * Records actor (`auth.user.id`) and mandatory `reason` in the immutable credit ledger.
 */
export async function POST(req: Request, ctx: Ctx) {
  const auth = await requireApiAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { delta?: unknown; reason?: unknown } | null;
  const delta = typeof body?.delta === "number" ? body.delta : NaN;
  const reason = typeof body?.reason === "string" ? body.reason : "";

  try {
    const res = await adjustUserAllowance({
      targetUserId: id,
      actorUserId: auth.user.id,
      delta,
      reason,
    });
    return NextResponse.json({ ok: true, ...res }, { headers: noStoreHeaders });
  } catch (e) {
    if (e instanceof QuotaError) {
      return NextResponse.json({ error: e.code, message: e.message }, { status: e.status, headers: noStoreHeaders });
    }
    throw e;
  }
}
