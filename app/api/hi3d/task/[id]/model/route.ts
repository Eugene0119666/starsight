import { NextResponse } from "next/server";
import { TASK_ID_RE } from "@/lib/hi3d/core";
import { fail, guardedUser } from "@/lib/hi3d/http";
import { readyModelForUser } from "@/lib/hi3d/server";

type Ctx = { params: Promise<{ id: string }> };

/** Downloading a 40 MB model and shrinking it takes a few seconds; allow up to 5 minutes. */
export const maxDuration = 300;

/**
 * GET /api/hi3d/task/[id]/model
 * Streams the shrunk private GLB model strictly to the initiating owner (or admin).
 * Models are kept in private storage (never public Blob) and served with `Cache-Control: private, no-store`.
 */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return guardedUser(req, async (user) => {
    if (!TASK_ID_RE.test(id)) return fail(400, "bad_task", "Unknown task.");
    const data = await readyModelForUser(user, id);
    return new NextResponse(new Blob([data as BlobPart], { type: "model/gltf-binary" }), {
      headers: {
        "Content-Type": "model/gltf-binary",
        "Content-Length": String(data.length),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}
