import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiAdmin } from "@/lib/auth/guards";
import { QuotaError, reconcileJob } from "@/lib/credits/server";

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST /api/admin/jobs/[id]/reconcile
 * Admin-only reconciliation for ambiguous submissions (`settle` or `release`) or failed settled jobs (`refund`).
 * Body: { action: "settle" | "release" | "refund", reason: string, providerTaskId?: string }.
 */
export async function POST(req: Request, ctx: Ctx) {
  const auth = await requireApiAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { action?: unknown; reason?: unknown; providerTaskId?: unknown } | null;
  const action = body?.action === "settle" || body?.action === "release" || body?.action === "refund" ? body.action : null;
  const reason = typeof body?.reason === "string" ? body.reason : "";
  const providerTaskId = typeof body?.providerTaskId === "string" ? body.providerTaskId : null;

  if (!action) {
    return NextResponse.json(
      { error: "bad_request", message: "Action must be settle, release, or refund." },
      { status: 400, headers: noStoreHeaders },
    );
  }

  try {
    const res = await reconcileJob({
      jobId: id,
      actorUserId: auth.user.id,
      action,
      reason,
      providerTaskId,
    });
    return NextResponse.json({ ok: true, ...res }, { headers: noStoreHeaders });
  } catch (e) {
    if (e instanceof QuotaError) {
      return NextResponse.json({ error: e.code, message: e.message }, { status: e.status, headers: noStoreHeaders });
    }
    throw e;
  }
}
