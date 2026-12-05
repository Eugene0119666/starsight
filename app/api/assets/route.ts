import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiUser } from "@/lib/auth/guards";
import { nameFromFile, type AssetKind } from "@/lib/assets";
import { WorkspaceError, listAssetsForUser, saveAssetForUser } from "@/lib/workspace-server";

/** GET /api/assets — lists the authenticated user's own private uploaded assets. */
export async function GET(req: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const assets = await listAssetsForUser(auth.user.id);
  return NextResponse.json({ assets }, { headers: noStoreHeaders });
}

/**
 * POST /api/assets — uploads a private photo or GLB asset for the authenticated user.
 * Stored strictly in owner-scoped private storage (never public Blob).
 */
export async function POST(req: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "bad_request", message: "Expected multipart form data." }, { status: 400, headers: noStoreHeaders });
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "bad_request", message: "Missing file upload." }, { status: 400, headers: noStoreHeaders });
  }

  const kindRaw = form.get("kind");
  const kind: AssetKind =
    kindRaw === "photo" || kindRaw === "model"
      ? kindRaw
      : file.type.startsWith("image/")
        ? "photo"
        : "model";
  const nameRaw = form.get("name");
  const name = typeof nameRaw === "string" && nameRaw.trim() ? nameRaw.trim() : nameFromFile(file.name);
  const thumbRaw = form.get("thumb");
  const thumb = typeof thumbRaw === "string" && thumbRaw ? thumbRaw : null;

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const result = await saveAssetForUser(auth.user.id, {
      kind,
      name,
      mime: file.type || (kind === "model" ? "model/gltf-binary" : "image/jpeg"),
      thumb,
      bytes,
    });
    return NextResponse.json(result, { headers: noStoreHeaders });
  } catch (e) {
    if (e instanceof WorkspaceError) {
      return NextResponse.json({ error: e.code, message: e.message }, { status: e.status, headers: noStoreHeaders });
    }
    throw e;
  }
}
