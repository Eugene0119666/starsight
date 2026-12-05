import { NextResponse } from "next/server";
import { TASK_ID_RE } from "@/lib/hi3d/core";
import { fail, guarded, noStore } from "@/lib/hi3d/http";
import { readyModel } from "@/lib/hi3d/server";

type Ctx = { params: Promise<{ id: string }> };

/** Downloading a 40 MB model and shrinking it takes a few seconds; allow up to the 5 minutes Vercel's free plan gives. */
export const maxDuration = 300;

/**
 * The finished model, shrunk for phones: the GLB itself on a laptop, or { url } to fetch it from Blob on Vercel.
 * The browser adds it to the asset library.
 */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return guarded(req, async () => {
    if (!TASK_ID_RE.test(id)) return fail(400, "bad_task", "Unknown task.");
    const m = await readyModel(id);
    if ("url" in m) return NextResponse.json({ url: m.url }, { headers: noStore });
    return new NextResponse(new Blob([m.data as BlobPart], { type: "model/gltf-binary" }), {
      headers: { "Content-Type": "model/gltf-binary", "Content-Length": String(m.data.length), "Cache-Control": "private, no-store" },
    });
  });
}
