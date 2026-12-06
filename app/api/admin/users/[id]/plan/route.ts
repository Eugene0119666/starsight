import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiAdmin } from "@/lib/auth/guards";
import { UserAccessError, setUserPlan } from "@/lib/auth/users";
import { QuotaError, adjustUserAllowance } from "@/lib/credits/server";
import { planOf } from "@/lib/billing";

type Ctx = { params: Promise<{ id: string }> };

/**
 * PUT /api/admin/users/[id]/plan  { plan, addCredits }
 * Admin-only: set a user's plan. With `addCredits` the plan's credits are added once, through the ledger, with the
 * admin as actor. Monthly top-ups are not automatic: an admin adds them the same way.
 */
export async function PUT(req: Request, ctx: Ctx) {
  const auth = await requireApiAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { plan?: unknown; addCredits?: unknown } | null;
  try {
    const plan = await setUserPlan({ targetUserId: id, plan: body?.plan });
    const p = planOf(plan);
    const added = body?.addCredits === true && p.credits > 0
      ? await adjustUserAllowance({ targetUserId: id, actorUserId: auth.user.id, delta: p.credits, reason: `${p.name} plan: ${p.credits.toLocaleString("en-MY")} credits` })
      : null;
    return NextResponse.json({ ok: true, plan, credits: added?.credits ?? null }, { headers: noStoreHeaders });
  } catch (e) {
    if (e instanceof UserAccessError || e instanceof QuotaError) {
      return NextResponse.json({ error: e.code, message: e.message }, { status: e.status, headers: noStoreHeaders });
    }
    throw e;
  }
}
