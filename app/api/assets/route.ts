import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiUser } from "@/lib/auth/guards";
import { nameFromFile, type AssetKind } from "@/lib/assets";
import { hasPrivateBlob, privateAssetUploadMode } from "@/lib/server/files";
import { WorkspaceError, listAssetsForUser, saveAssetForUser } from "@/lib/workspace-server";

/** Stay below Vercel's 4.5 MB function request body limit when direct multipart is hit on Vercel with Private Blob. */
const VERCEL_DIRECT_MAX_BYTES = 4_000_000;

/** GET /api/assets — lists the authenticated user's own private uploaded assets and active upload mode. */
export async function GET(req: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const assets = await listAssetsForUser(auth.user.id);
  return NextResponse.json(
    {
      assets,
      uploadMode: privateAssetUploadMode(),
      ownerPrefix: `private-assets/${auth.user.id}`,
    },
    { headers: noStoreHeaders },
  );
}

/**
 * POST /api/assets — direct multipart upload for a private photo or GLB asset.
 *
 * - Retained as the simple local / non-Private-Blob path (stores in `.data/private-files` or Neon).
 * - On Vercel with `PRIVATE_BLOB_READ_WRITE_TOKEN`, large files (> 4.5 MB) use the narrowly scoped
 *   private signed upload path (`/api/assets/upload` + `/api/assets/finalize`) instead of passing
 *   the file body through the serverless function.
 */
export async function POST(req: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  if (process.env.VERCEL && hasPrivateBlob()) {
    const contentLength = Number(req.headers.get("content-length") ?? 0);
    if (Number.isFinite(contentLength) && contentLength > VERCEL_DIRECT_MAX_BYTES) {
      return NextResponse.json(
        {
          error: "too_large",
          message: "Uploads above 4 MB must use the scoped private Blob upload endpoint (/api/assets/upload).",
        },
        { status: 413, headers: noStoreHeaders },
      );
    }
  }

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
