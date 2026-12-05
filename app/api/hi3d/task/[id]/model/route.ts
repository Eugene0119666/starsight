import { readFile } from "node:fs/promises";
import { NextResponse } from "next/server";
import { TASK_ID_RE } from "@/lib/hi3d/core";
import { fail, guarded } from "@/lib/hi3d/http";
import { readyModel } from "@/lib/hi3d/server";

type Ctx = { params: Promise<{ id: string }> };

/** Downloading a 40 MB model and shrinking it takes up to a few minutes the first time. */
export const maxDuration = 300;

/** The finished model, shrunk for phones. The browser adds it to the asset library. */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return guarded(req, async () => {
    if (!TASK_ID_RE.test(id)) return fail(400, "bad_task", "Unknown task.");
    const data = await readFile(await readyModel(id));
    return new NextResponse(new Blob([data], { type: "model/gltf-binary" }), {
      headers: { "Content-Type": "model/gltf-binary", "Content-Length": String(data.length), "Cache-Control": "private, no-store" },
    });
  });
}
