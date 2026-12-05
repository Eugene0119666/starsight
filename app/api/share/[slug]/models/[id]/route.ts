import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse, type NextRequest } from "next/server";
import { ASSET_ID_RE } from "@/lib/assets";
import { MAX_MODEL_BYTES, SLUG_RE, canWrite, confirmBlobModel, getModel, getShare, mayAddModel, modelPath, modelUpload, putModel } from "@/lib/share-server";

/**
 * A 3D model from the planner's asset library, copied with the shared proposal so the client's phone can load it.
 * The id is the file's hash, so a given URL always serves the same bytes.
 *
 * On Vercel the file lives in Blob: the browser uploads it straight there (POST hands out a one-file upload pass),
 * then a PUT with no body asks the server to check it, and GET sends phones to it.
 */

type Ctx = { params: Promise<{ slug: string; id: string }> };
const noStore = { "Cache-Control": "no-store" };
const err = (error: string, status: number) => NextResponse.json({ error }, { status, headers: noStore });

async function find(ctx: Ctx) {
  const { slug, id } = await ctx.params;
  return SLUG_RE.test(slug) && ASSET_ID_RE.test(id) ? getModel(slug, id) : null;
}

const glb = (data: Uint8Array, body: boolean) =>
  new NextResponse(body ? new Blob([data as BlobPart], { type: "model/gltf-binary" }) : null, {
    headers: { "Content-Type": "model/gltf-binary", "Content-Length": String(data.length), "Cache-Control": "private, max-age=86400, immutable" },
  });

export async function GET(_req: NextRequest, ctx: Ctx) {
  const m = await find(ctx);
  if (!m) return err("not_found", 404);
  return "url" in m ? NextResponse.redirect(m.url, 307) : glb(m.data, true);
}

export async function HEAD(_req: NextRequest, ctx: Ctx) {
  const m = await find(ctx);
  if (!m) return new NextResponse(null, { status: 404, headers: noStore });
  return "url" in m ? NextResponse.redirect(m.url, 307) : glb(m.data, false);
}

/** POST: Blob's upload handshake. The share token travels as the client payload. */
export async function POST(req: NextRequest, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  if (modelUpload() !== "blob" || !SLUG_RE.test(slug)) return err("not_found", 404);
  const body = (await req.json().catch(() => null)) as HandleUploadBody | null;
  if (!body) return err("bad_json", 400);
  try {
    const r = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        if (pathname !== modelPath(slug, id)) throw new Error("wrong_path");
        const ok = await mayAddModel(slug, id, clientPayload);
        if (ok !== "ok") throw new Error(ok);
        return { allowedContentTypes: ["model/gltf-binary"], maximumSizeInBytes: MAX_MODEL_BYTES, addRandomSuffix: false, allowOverwrite: true };
      },
    });
    return NextResponse.json(r, { headers: noStore });
  } catch (e) {
    return err(e instanceof Error ? e.message : "refused", 403);
  }
}

/**
 * PUT with the GLB bytes (laptop demo), or with no body after a Blob upload. Header x-share-token: the same token as
 * the proposal.
 */
export async function PUT(req: NextRequest, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  if (!SLUG_RE.test(slug) || !ASSET_ID_RE.test(id) || !(await getShare(slug))) return err("not_found", 404);
  if (!(await canWrite(slug, req.headers.get("x-share-token")))) return err("not_owner", 403);
  let r;
  if (modelUpload() === "blob") r = await confirmBlobModel(slug, id);
  else {
    if (Number(req.headers.get("content-length") ?? 0) > MAX_MODEL_BYTES) return err("too_large", 413);
    r = await putModel(slug, id, new Uint8Array(await req.arrayBuffer()));
  }
  const status = r === "ok" ? 200 : r === "too_large" ? 413 : r === "not_found" ? 404 : 400;
  return r === "ok" ? NextResponse.json({ ok: true }, { headers: noStore }) : err(r, status);
}
