import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiUser } from "@/lib/auth/guards";
import { MAX_BODY_BYTES } from "@/lib/share-server";
import { importLegacyWorkspaceForUser } from "@/lib/workspace-server";

/**
 * POST /api/workspace/import
 * Explicitly imports existing local browser workspace data into the authenticated user's Neon workspace.
 * Preserves legacy published links only when `legacyShareToken` proves legacy browser ownership; never
 * hands another account's proposal over.
 */
export async function POST(req: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "too_large", message: "Import payload is too large." }, { status: 413, headers: noStoreHeaders });
  }
  let body: { db?: unknown; legacyShareToken?: unknown };
  try {
    body = JSON.parse(text) as { db?: unknown; legacyShareToken?: unknown };
  } catch {
    return NextResponse.json({ error: "bad_json", message: "Invalid JSON." }, { status: 400, headers: noStoreHeaders });
  }

  const legacyShareToken = typeof body.legacyShareToken === "string" ? body.legacyShareToken : null;
  const result = await importLegacyWorkspaceForUser(auth.user.id, { rawDb: body.db, legacyShareToken });
  return NextResponse.json({ ok: true, ...result }, { headers: noStoreHeaders });
}
