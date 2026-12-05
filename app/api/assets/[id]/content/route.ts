import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiUser } from "@/lib/auth/guards";
import { readAssetBytesForUser } from "@/lib/workspace-server";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/assets/[id]/content
 * Serves private uploaded photo or GLB bytes strictly to the authenticated asset owner.
 * Never accessible to guests or other user accounts.
 */
export async function GET(req: Request, ctx: Ctx) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const found = await readAssetBytesForUser(auth.user.id, id);
  if (!found) {
    return NextResponse.json({ error: "not_found" }, { status: 404, headers: noStoreHeaders });
  }
  return new NextResponse(new Blob([found.bytes as BlobPart], { type: found.mime }), {
    headers: {
      "Content-Type": found.mime,
      "Content-Length": String(found.bytes.length),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
