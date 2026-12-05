import { NextResponse } from "next/server";
import { type AssetKind } from "@/lib/assets";
import { noStoreHeaders, requireApiUser } from "@/lib/auth/guards";
import { WorkspaceError, finalizePrivateBlobAssetForUser } from "@/lib/workspace-server";

/** Streaming & hashing up to 50 MB from Vercel Private Blob before persisting metadata. */
export const maxDuration = 60;

/**
 * POST /api/assets/finalize
 *
 * Verifies an object uploaded directly to Vercel Private Blob (size bound, content type,
 * GLB/image magic header, and SHA-256 content ID match) before saving metadata into `pd_assets`.
 * Any mismatched, invalid, or oversized blob is deleted immediately.
 */
export async function POST(req: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  let body: { assetId?: unknown; kind?: unknown; name?: unknown; mime?: unknown; thumb?: unknown };
  try {
    body = (await req.json()) as { assetId?: unknown; kind?: unknown; name?: unknown; mime?: unknown; thumb?: unknown };
  } catch {
    return NextResponse.json({ error: "bad_json", message: "Expected JSON body." }, { status: 400, headers: noStoreHeaders });
  }

  const assetId = typeof body.assetId === "string" ? body.assetId : "";
  const kind = body.kind as AssetKind;
  const name = typeof body.name === "string" ? body.name : "Untitled";
  const mime = typeof body.mime === "string" ? body.mime : kind === "model" ? "model/gltf-binary" : "";
  const thumb = typeof body.thumb === "string" && body.thumb ? body.thumb : null;

  try {
    const result = await finalizePrivateBlobAssetForUser(auth.user.id, {
      assetId,
      kind,
      name,
      mime,
      thumb,
    });
    return NextResponse.json(result, { headers: noStoreHeaders });
  } catch (e) {
    if (e instanceof WorkspaceError) {
      return NextResponse.json({ error: e.code, message: e.message }, { status: e.status, headers: noStoreHeaders });
    }
    return NextResponse.json(
      { error: "temporary_error", message: "Temporary error verifying the uploaded file. Please retry finalize." },
      { status: 503, headers: noStoreHeaders },
    );
  }
}
