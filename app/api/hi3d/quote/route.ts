import { NextResponse } from "next/server";
import { fail, guarded, noStore } from "@/lib/hi3d/http";
import { MAX_CREDITS, quoteModel } from "@/lib/hi3d/server";

const MIMES = ["image/png", "image/jpeg", "image/webp"];
const MAX_BASE64 = 4_000_000; // about 3 MB of image, under Vercel's 4.5 MB request limit

/** POST { image: base64, mime }: uploads the item photo to Hi3D and returns the price in credits. Free. */
export async function POST(req: Request) {
  return guarded(req, async () => {
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BASE64 + 1000) return fail(413, "too_large", "That photo is too large.");
    const body = (await req.json().catch(() => null)) as { image?: unknown; mime?: unknown } | null;
    const image = typeof body?.image === "string" ? body.image : "";
    const mime = typeof body?.mime === "string" ? body.mime : "";
    if (!image || image.length > MAX_BASE64 || !/^[A-Za-z0-9+/=]+$/.test(image)) return fail(400, "bad_image", "Send the photo as base64.");
    if (!MIMES.includes(mime)) return fail(400, "bad_image", "The photo must be PNG, JPG or WebP.");
    return NextResponse.json({ ...(await quoteModel(image, mime)), maxCredits: MAX_CREDITS }, { headers: noStore });
  });
}
