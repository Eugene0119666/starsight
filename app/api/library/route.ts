import type { NextRequest } from "next/server";
import { gate, ok } from "@/lib/server/library-http";
import { libraryMode, listAssets, listTemplates, maxLibraryBytes } from "@/lib/server/library-store";
import { ownerFolder } from "@/lib/server/owner";

/** The library's assets (records only; files are fetched one by one when used) and template summaries. */
export async function GET(req: NextRequest) {
  const g = gate(req);
  if ("res" in g) return g.res;
  const [assets, templates] = await Promise.all([listAssets(g.owner), listTemplates(g.owner)]);
  return ok({
    mode: libraryMode(),
    folder: ownerFolder(g.owner),
    maxBytes: maxLibraryBytes(),
    usedBytes: assets.reduce((s, a) => s + a.bytes, 0),
    assets,
    templates,
  });
}
