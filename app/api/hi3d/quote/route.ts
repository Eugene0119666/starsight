import { NextResponse } from "next/server";
import { MAX_REFERENCES_BASE64, readQuoteRequest } from "@/lib/hi3d/core";
import { fail, guarded, noStore } from "@/lib/hi3d/http";
import { MAX_CREDITS, quoteModel } from "@/lib/hi3d/server";

/**
 * POST { references: [{ image: base64, mime }] (1 to 4 views: front, back, left, right), prompt? }, or the older
 * { image, mime }: uploads the pictures to Hi3D and returns the price in credits. Free.
 */
export async function POST(req: Request) {
  return guarded(req, async () => {
    if (Number(req.headers.get("content-length") ?? 0) > MAX_REFERENCES_BASE64 + 4000) return fail(413, "too_large", "The pictures are too large together.");
    const read = readQuoteRequest(await req.json().catch(() => null));
    if ("error" in read) return fail(400, "bad_image", read.error);
    return NextResponse.json({ ...(await quoteModel(read.references, read.prompt)), maxCredits: MAX_CREDITS }, { headers: noStore });
  });
}
