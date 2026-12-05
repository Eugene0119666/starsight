import type { NextRequest } from "next/server";
import { gate, ok } from "@/lib/server/library-http";
import { libraryMode, listTemplates } from "@/lib/server/library-store";

/** GET /api/library — lists the signed-in user's own saved event templates. */
export async function GET(req: NextRequest) {
  const g = await gate(req);
  if ("res" in g) return g.res;
  const templates = await listTemplates(g.owner);
  return ok({
    mode: libraryMode(),
    templates,
  });
}
