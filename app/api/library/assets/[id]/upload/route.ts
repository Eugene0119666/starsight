import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse, type NextRequest } from "next/server";
import { readAssetMeta } from "@/lib/library";
import { fail, gate, noStore, refuse } from "@/lib/server/library-http";
import { filePathOf, libraryMode, maxLibraryBytes, usedBytes } from "@/lib/server/library-store";

/**
 * Blob's upload handshake: hands the browser a pass to put one file straight into Blob, so a 50 MB model never
 * passes through a function (Vercel caps a request at 4.5 MB). The pass names the file's path in this owner's
 * folder and its exact size. The asset record travels as the client payload.
 */

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, ctx: Ctx) {
  const g = gate(req);
  if ("res" in g) return g.res;
  if (libraryMode() !== "cloud") return fail(404, "not_found", "Uploads go to the file route on this server.");
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as HandleUploadBody | null;
  if (!body) return refuse("bad_json");
  const owner = g.owner;
  try {
    const r = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        const meta = readAssetMeta(JSON.parse(clientPayload ?? "null"), id);
        if ("error" in meta) throw new Error(meta.error);
        if (pathname !== filePathOf(owner, meta)) throw new Error("bad_url");
        if ((await usedBytes(owner, id)) + meta.bytes > maxLibraryBytes()) throw new Error("full");
        return { allowedContentTypes: [meta.mime], maximumSizeInBytes: meta.bytes, addRandomSuffix: false, allowOverwrite: true };
      },
    });
    return NextResponse.json(r, { headers: noStore });
  } catch (e) {
    return refuse(e instanceof Error ? e.message : "bad_url", 403);
  }
}
