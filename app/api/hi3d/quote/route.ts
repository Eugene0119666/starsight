import { NextResponse } from "next/server";
import { MAX_REFERENCES_BASE64, readQuoteRequest } from "@/lib/hi3d/core";
import { fail, guardedUser, noStore } from "@/lib/hi3d/http";
import { quoteModelForUser } from "@/lib/hi3d/server";

/**
 * POST /api/hi3d/quote
 * Gets Hi3D's live free quote for 1-4 item pictures and binds the quote strictly to the signed-in user.
 * Returns the user's own Starsight quota summary — never Hi3D's provider account balance.
 */
export async function POST(req: Request) {
  return guardedUser(req, async (user) => {
    if (Number(req.headers.get("content-length") ?? 0) > MAX_REFERENCES_BASE64 + 8000) {
      return fail(413, "too_large", "The pictures are too large together.");
    }
    const raw = (await req.json().catch(() => null)) as { itemId?: unknown; itemName?: unknown } | null;
    const read = readQuoteRequest(raw);
    if ("error" in read) return fail(400, "bad_image", read.error);
    const itemId = typeof raw?.itemId === "string" ? raw.itemId.slice(0, 80) : null;
    const itemName = typeof raw?.itemName === "string" ? raw.itemName.slice(0, 120) : null;
    const quote = await quoteModelForUser(user.id, read.references, read.prompt, { itemId, itemName });
    return NextResponse.json(quote, { headers: noStore });
  });
}
