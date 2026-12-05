import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiUser } from "@/lib/auth/guards";
import { resolveAssetDownloadForUser } from "@/lib/workspace-server";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/assets/[id]/content
 * Serves private uploaded photos or GLBs strictly to the authenticated asset owner:
 * - On Vercel with `PRIVATE_BLOB_READ_WRITE_TOKEN`: issues a short-lived (60 s) narrowly scoped
 *   private signed GET redirect (`307`), allowing > 4.5 MB GLB downloads without hitting Vercel's
 *   function response body limit.
 * - Locally / Neon-only: streams private bytes directly.
 * Never accessible to guests or other user accounts.
 */
export async function GET(req: Request, ctx: Ctx) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const resolved = await resolveAssetDownloadForUser(auth.user.id, id);
  if (!resolved) {
    return NextResponse.json({ error: "not_found" }, { status: 404, headers: noStoreHeaders });
  }
  if (resolved.kind === "signed_url") {
    return NextResponse.redirect(resolved.url, {
      status: 307,
      headers: {
        "Cache-Control": "private, no-store",
        Vary: "Cookie",
      },
    });
  }
  return new NextResponse(new Blob([resolved.bytes as BlobPart], { type: resolved.mime }), {
    headers: {
      "Content-Type": resolved.mime,
      "Content-Length": String(resolved.bytes.length),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
