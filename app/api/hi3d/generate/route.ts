import { NextResponse } from "next/server";
import { QUOTE_ID_RE } from "@/lib/hi3d/core";
import { fail, guarded, noStore } from "@/lib/hi3d/http";
import { startModel } from "@/lib/hi3d/server";

/**
 * POST { quoteId }: spends the credits. The price checked is the one Hi3D quoted to this server, never a number from
 * the browser, and anything above HI3D_MAX_CREDITS is refused.
 */
export async function POST(req: Request) {
  return guarded(req, async () => {
    const body = (await req.json().catch(() => null)) as { quoteId?: unknown } | null;
    const quoteId = typeof body?.quoteId === "string" ? body.quoteId : "";
    if (!QUOTE_ID_RE.test(quoteId)) return fail(400, "bad_quote", "Get a price first.");
    return NextResponse.json(await startModel(quoteId), { headers: noStore });
  });
}
