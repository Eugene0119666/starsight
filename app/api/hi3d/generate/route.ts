import { NextResponse } from "next/server";
import { QUOTE_ID_RE } from "@/lib/hi3d/core";
import { fail, guardedUser, noStore } from "@/lib/hi3d/http";
import { startModelForUser } from "@/lib/hi3d/server";

/**
 * POST /api/hi3d/generate
 * Body: { quoteId, confirmed: true }.
 * Verifies user confirmation, quote ownership, live price <= HI3D_MAX_CREDITS, and atomically
 * reserves StarSight credits before calling Hi3D. Idempotent against concurrent submissions & retries.
 */
export async function POST(req: Request) {
  return guardedUser(req, async (user) => {
    const body = (await req.json().catch(() => null)) as { quoteId?: unknown; confirmed?: unknown } | null;
    const quoteId = typeof body?.quoteId === "string" ? body.quoteId : "";
    if (!QUOTE_ID_RE.test(quoteId)) return fail(400, "bad_quote", "Get a price first.");
    if (body?.confirmed !== true) {
      return fail(400, "confirmation_required", "Confirm the quoted credit amount before starting generation.");
    }
    return NextResponse.json(await startModelForUser(user.id, quoteId), { headers: noStore });
  });
}
