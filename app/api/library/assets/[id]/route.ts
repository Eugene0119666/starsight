import type { NextRequest } from "next/server";
import { cleanName } from "@/lib/assets";
import { readAssetMeta } from "@/lib/library";
import { gate, ok, refuse } from "@/lib/server/library-http";
import { checkUploaded, getAsset, libraryMode, maxLibraryBytes, readLibraryFile, removeLibraryAsset, renameLibraryAsset, saveAsset, usedBytes } from "@/lib/server/library-store";

/**
 * One asset in the library. PUT records it once its file is stored: in the cloud the browser has uploaded the file
 * to Blob (body { asset, url }) and it is checked here; on a laptop it was sent to ./file first (body { asset }).
 */

type Ctx = { params: Promise<{ id: string }> };

export async function PUT(req: NextRequest, ctx: Ctx) {
  const g = gate(req);
  if ("res" in g) return g.res;
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { asset?: unknown; url?: unknown } | null;
  const meta = readAssetMeta(body?.asset, id);
  if ("error" in meta) return refuse(meta.error);
  if ((await usedBytes(g.owner, id)) + meta.bytes > maxLibraryBytes()) return refuse("full", 413);

  let url: string | null = null;
  if (libraryMode() === "cloud") {
    const check = await checkUploaded(g.owner, meta, body?.url);
    if (check !== "ok") return refuse(check, check === "not_uploaded" ? 409 : 400);
    url = body!.url as string;
  } else if (!(await readLibraryFile(g.owner, meta))) {
    return refuse("not_uploaded", 409);
  }
  // keep the first upload's date, so the list order does not jump when a laptop sends it again
  const had = await getAsset(g.owner, id);
  await saveAsset(g.owner, { ...meta, url, createdAt: had?.createdAt ?? meta.createdAt });
  return ok({ ok: true, url });
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const g = gate(req);
  if ("res" in g) return g.res;
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { name?: unknown } | null;
  const name = typeof body?.name === "string" ? cleanName(body.name) : null;
  if (!name) return refuse("bad_name");
  return (await renameLibraryAsset(g.owner, id, name)) ? ok({ ok: true }) : refuse("not_found", 404);
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const g = gate(req);
  if ("res" in g) return g.res;
  const { id } = await ctx.params;
  await removeLibraryAsset(g.owner, id);
  return ok({ ok: true });
}
