import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse, type NextRequest } from "next/server";
import { ASSET_ID_RE } from "@/lib/assets";
import { noStoreHeaders, requireApiUser } from "@/lib/auth/guards";
import {
  MAX_MODEL_BYTES,
  SLUG_RE,
  confirmBlobModel,
  getModel,
  getShare,
  mayUserAddModel,
  modelPath,
  modelUpload,
  putModel,
} from "@/lib/share-server";

/**
 * Published 3D models explicitly referenced by a guest proposal.
 *
 * - GET / HEAD: public read-only access ONLY for models published with `slug`.
 * - POST / PUT: strictly authenticated share owner only, and only for model IDs actually used in `slug`.
 */

type Ctx = { params: Promise<{ slug: string; id: string }> };
const err = (error: string, status: number) => NextResponse.json({ error }, { status, headers: noStoreHeaders });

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
  if (!m) return new NextResponse(null, { status: 404, headers: noStoreHeaders });
  return "url" in m ? NextResponse.redirect(m.url, 307) : glb(m.data, false);
}

/** POST: public Blob upload handshake strictly for the authenticated owner of this published share. */
export async function POST(req: NextRequest, ctx: Ctx) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const { slug, id } = await ctx.params;
  if (modelUpload() !== "blob" || !SLUG_RE.test(slug) || !ASSET_ID_RE.test(id)) return err("not_found", 404);
  const body = (await req.json().catch(() => null)) as HandleUploadBody | null;
  if (!body) return err("bad_json", 400);
  try {
    const r = await handleUpload({
      body,
      request: req,
      token: process.env.BLOB_READ_WRITE_TOKEN,
      onBeforeGenerateToken: async (pathname) => {
        if (pathname !== modelPath(slug, id)) throw new Error("wrong_path");
        const ok = await mayUserAddModel(slug, id, auth.user.id);
        if (ok !== "ok") throw new Error(ok);
        return { allowedContentTypes: ["model/gltf-binary"], maximumSizeInBytes: MAX_MODEL_BYTES, addRandomSuffix: false, allowOverwrite: true };
      },
    });
    return NextResponse.json(r, { headers: noStoreHeaders });
  } catch (e) {
    return err(e instanceof Error ? e.message : "refused", 403);
  }
}

/** PUT with GLB bytes (direct upload), or empty body after public Blob upload. Authenticated owner only. */
export async function PUT(req: NextRequest, ctx: Ctx) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const { slug, id } = await ctx.params;
  if (!SLUG_RE.test(slug) || !ASSET_ID_RE.test(id) || !(await getShare(slug))) return err("not_found", 404);

  const check = await mayUserAddModel(slug, id, auth.user.id);
  if (check === "not_found") return err("not_found", 404);
  if (check === "not_owner") return err("not_owner", 403);
  if (check === "not_used") return err("not_used", 400);

  let r;
  if (modelUpload() === "blob") r = await confirmBlobModel(slug, id);
  else {
    if (Number(req.headers.get("content-length") ?? 0) > MAX_MODEL_BYTES) return err("too_large", 413);
    r = await putModel(slug, id, new Uint8Array(await req.arrayBuffer()));
  }
  const status = r === "ok" ? 200 : r === "too_large" ? 413 : r === "not_found" ? 404 : 400;
  return r === "ok" ? NextResponse.json({ ok: true }, { headers: noStoreHeaders }) : err(r, status);
}
