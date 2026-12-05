import { NextResponse, type NextRequest } from "next/server";
import { ASSET_ID_RE, MODEL_MAX_BYTES, PHOTO_TYPE_RE } from "@/lib/assets";
import { PHOTO_SAVED_MAX_BYTES } from "@/lib/library";
import { gate, refuse } from "@/lib/server/library-http";
import { getAsset, libraryMode, putLocalFile, readLibraryFile } from "@/lib/server/library-store";

/**
 * An asset's file. GET sends it (from Blob, by redirect, in the cloud). PUT takes the bytes on a laptop demo, where
 * there is no Blob store: query kind=photo|model and the photo's type, as the browser saved it.
 */

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, ctx: Ctx) {
  const g = gate(req);
  if ("res" in g) return g.res;
  const { id } = await ctx.params;
  const a = ASSET_ID_RE.test(id) ? await getAsset(g.owner, id) : null;
  if (!a) return refuse("not_found", 404);
  if (a.url) return NextResponse.redirect(a.url, 307);
  const data = await readLibraryFile(g.owner, a);
  if (!data) return refuse("not_found", 404);
  return new NextResponse(new Blob([data as BlobPart], { type: a.mime }), {
    headers: { "Content-Type": a.mime, "Content-Length": String(data.length), "Cache-Control": "private, max-age=86400, immutable" },
  });
}

export async function PUT(req: NextRequest, ctx: Ctx) {
  const g = gate(req);
  if ("res" in g) return g.res;
  if (libraryMode() !== "local") return refuse("bad_url", 404);
  const { id } = await ctx.params;
  const q = req.nextUrl.searchParams;
  const kind = q.get("kind");
  const mime = kind === "model" ? "model/gltf-binary" : (q.get("mime") ?? "");
  if (!ASSET_ID_RE.test(id)) return refuse("bad_id");
  if ((kind !== "photo" && kind !== "model") || (kind === "photo" && !PHOTO_TYPE_RE.test(mime))) return refuse("bad_type");
  const max = kind === "model" ? MODEL_MAX_BYTES : PHOTO_SAVED_MAX_BYTES;
  if (Number(req.headers.get("content-length") ?? 0) > max) return refuse("too_large", 413);
  const data = new Uint8Array(await req.arrayBuffer());
  if (data.length > max) return refuse("too_large", 413);
  const r = await putLocalFile(g.owner, { id, kind, mime }, data);
  return r === "ok" ? NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } }) : refuse(r);
}
