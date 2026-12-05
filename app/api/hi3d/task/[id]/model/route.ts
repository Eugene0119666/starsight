import { NextResponse } from "next/server";
import { TASK_ID_RE } from "@/lib/hi3d/core";
import { fail, guardedUser } from "@/lib/hi3d/http";
import { readyModelForUser } from "@/lib/hi3d/server";

type Ctx = { params: Promise<{ id: string }> };

/** Downloading a 40 MB model and shrinking it takes a few seconds; allow up to 5 minutes. */
export const maxDuration = 300;

/**
 * GET /api/hi3d/task/[id]/model
 * Delivers the shrunk private GLB model strictly to the initiating owner (or admin).
 * - On Vercel with `PRIVATE_BLOB_READ_WRITE_TOKEN`: issues a short-lived narrowly scoped private
 *   signed GET redirect (`307`), supporting models > 4.5 MB without hitting function response limits.
 * - Locally / Neon-only: streams private bytes directly with `Cache-Control: private, no-store`.
 */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return guardedUser(req, async (user) => {
    if (!TASK_ID_RE.test(id)) return fail(400, "bad_task", "Unknown task.");
    const model = await readyModelForUser(user, id);
    if (model.kind === "signed_url") {
      return NextResponse.redirect(model.url, {
        status: 307,
        headers: {
          "Cache-Control": "private, no-store",
          Vary: "Cookie",
        },
      });
    }
    return new NextResponse(new Blob([model.data as BlobPart], { type: "model/gltf-binary" }), {
      headers: {
        "Content-Type": "model/gltf-binary",
        "Content-Length": String(model.data.length),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}
