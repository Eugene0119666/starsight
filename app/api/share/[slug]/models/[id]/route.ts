import { NextResponse, type NextRequest } from "next/server";
import { ASSET_ID_RE } from "@/lib/assets";
import { MAX_MODEL_BYTES, SLUG_RE, canWrite, getModel, getShare, putModel } from "@/lib/share-server";

/**
 * A 3D model from the planner's asset library, copied to the app server with the shared proposal so the client's
 * phone can load it. The id is the file's hash, so a given URL always serves the same bytes.
 */

type Ctx = { params: Promise<{ slug: string; id: string }> };
const noStore = { "Cache-Control": "no-store" };

async function find(ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const ok = SLUG_RE.test(slug) && ASSET_ID_RE.test(id);
  return { slug, id, data: ok ? getModel(slug, id) : null };
}

const glb = (data: Uint8Array, body: boolean) =>
  new NextResponse(body ? new Blob([data as BlobPart], { type: "model/gltf-binary" }) : null, {
    headers: { "Content-Type": "model/gltf-binary", "Content-Length": String(data.length), "Cache-Control": "private, max-age=86400, immutable" },
  });

export async function GET(_req: NextRequest, ctx: Ctx) {
  const { data } = await find(ctx);
  return data ? glb(data, true) : NextResponse.json({ error: "not_found" }, { status: 404, headers: noStore });
}

export async function HEAD(_req: NextRequest, ctx: Ctx) {
  const { data } = await find(ctx);
  return data ? glb(data, false) : new NextResponse(null, { status: 404, headers: noStore });
}

/** PUT: the planner's browser sends the GLB bytes. Header x-share-token: the same token as the proposal. */
export async function PUT(req: NextRequest, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  if (!SLUG_RE.test(slug) || !ASSET_ID_RE.test(id) || !getShare(slug)) return NextResponse.json({ error: "not_found" }, { status: 404, headers: noStore });
  if (!canWrite(slug, req.headers.get("x-share-token"))) return NextResponse.json({ error: "not_owner" }, { status: 403, headers: noStore });
  if (Number(req.headers.get("content-length") ?? 0) > MAX_MODEL_BYTES) return NextResponse.json({ error: "too_large" }, { status: 413, headers: noStore });
  const data = new Uint8Array(await req.arrayBuffer());
  const r = putModel(slug, id, data);
  const status = r === "ok" ? 200 : r === "too_large" ? 413 : r === "not_found" ? 404 : 400;
  return NextResponse.json(r === "ok" ? { ok: true } : { error: r }, { status, headers: noStore });
}
