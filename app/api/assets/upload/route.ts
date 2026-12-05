import { NextResponse } from "next/server";
import { ASSET_ID_RE, MODEL_MAX_BYTES, PHOTO_MAX_BYTES, PHOTO_TYPE_RE, type AssetKind } from "@/lib/assets";
import { noStoreHeaders, requireApiUser } from "@/lib/auth/guards";
import { createPrivateSignedUpload, hasPrivateBlob, privateBlobExists } from "@/lib/server/files";
import { getAssetForUser, privateAssetPath } from "@/lib/workspace-server";

interface UploadHandshakeBody {
  type?: unknown;
  payload?: {
    pathname?: unknown;
    clientPayload?: unknown;
    multipart?: unknown;
  };
}

interface AssetUploadClientPayload {
  kind?: unknown;
  assetId?: unknown;
  mime?: unknown;
  size?: unknown;
}

const bad = (error: string, message: string, status: number) =>
  NextResponse.json({ error, message }, { status, headers: noStoreHeaders });

/**
 * POST /api/assets/upload
 *
 * Narrowly scoped private signed-upload handshake compatible with `@vercel/blob/client`'s `uploadPresigned()`.
 *
 * Security invariants:
 * - Authenticated active session + same-origin check via `requireApiUser`.
 * - Pathname is strictly pinned to `private-assets/<authenticatedUserId>/<assetId>` (no wildcards, no cross-user paths).
 * - Content type and `maximumSizeInBytes` are strictly bounded per asset kind (50 MB GLB / 8 MB photo) and declared size.
 * - `allowOverwrite` is strictly `false` so a pre-finalize credential can never replace already-uploaded or verified bytes.
 * - Already-finalized assets return `409` (`already_exists`); already-uploaded unfinalized blobs return `409`
 *   (`upload_exists_unfinalized`) so callers verify via `/api/assets/finalize` instead of overwriting.
 * - Metadata is NOT persisted here; the client must call `POST /api/assets/finalize` after upload so the server
 *   verifies the actual Private Blob bytes (size, magic header, SHA-256 hash) before recording `pd_assets`.
 */
export async function POST(req: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  if (!hasPrivateBlob()) {
    return bad("presigned_unavailable", "Private Blob presigned uploads are not enabled on this server.", 400);
  }

  let body: UploadHandshakeBody;
  try {
    body = (await req.json()) as UploadHandshakeBody;
  } catch {
    return bad("bad_json", "Expected JSON upload request.", 400);
  }

  if (body?.type !== "blob.generate-presigned-url" || !body.payload || typeof body.payload !== "object") {
    return bad("bad_request", "Unsupported upload handshake event.", 400);
  }

  const pathname = typeof body.payload.pathname === "string" ? body.payload.pathname : "";
  const rawClientPayload = body.payload.clientPayload;
  let parsedPayload: AssetUploadClientPayload;
  if (typeof rawClientPayload === "string") {
    try {
      parsedPayload = JSON.parse(rawClientPayload) as AssetUploadClientPayload;
    } catch {
      return bad("bad_request", "Invalid upload metadata payload.", 400);
    }
  } else if (rawClientPayload && typeof rawClientPayload === "object") {
    parsedPayload = rawClientPayload as AssetUploadClientPayload;
  } else {
    return bad("bad_request", "Missing upload metadata payload.", 400);
  }

  const kind = parsedPayload.kind as AssetKind;
  if (kind !== "photo" && kind !== "model") {
    return bad("bad_request", "Unsupported asset kind.", 400);
  }

  const assetId = typeof parsedPayload.assetId === "string" ? parsedPayload.assetId : "";
  if (!ASSET_ID_RE.test(assetId)) {
    return bad("bad_request", "Invalid asset ID.", 400);
  }

  const expectedPath = privateAssetPath(auth.user.id, assetId);
  if (pathname !== expectedPath) {
    return bad("forbidden", "Upload path must be scoped strictly to your own account and asset ID.", 403);
  }

  const size = typeof parsedPayload.size === "number" ? parsedPayload.size : Number.NaN;
  if (!Number.isInteger(size) || size <= 0) {
    return bad("bad_request", "Upload size must be a positive integer byte count.", 400);
  }

  const maxBytes = kind === "model" ? MODEL_MAX_BYTES : PHOTO_MAX_BYTES;
  if (size > maxBytes) {
    return bad(
      "too_large",
      kind === "model" ? "3D models must be 50 MB or smaller." : "Photos must be 8 MB or smaller.",
      413,
    );
  }

  const rawMime = typeof parsedPayload.mime === "string" ? parsedPayload.mime.trim() : "";
  let normalizedMime: string;
  if (kind === "model") {
    if (rawMime && rawMime !== "model/gltf-binary") {
      return bad("bad_request", "3D models must use content type model/gltf-binary.", 400);
    }
    normalizedMime = "model/gltf-binary";
  } else {
    if (!PHOTO_TYPE_RE.test(rawMime)) {
      return bad("bad_request", "Photos must be PNG, JPG or WebP.", 400);
    }
    normalizedMime = rawMime;
  }

  // Never issue an upload credential for an already verified asset row
  const existing = await getAssetForUser(auth.user.id, assetId);
  if (existing) {
    return bad("already_exists", "This asset is already saved in your library.", 409);
  }

  // If the object is already present in Private Blob (e.g. upload succeeded and finalize needs retry),
  // refuse to issue a new upload credential and direct the caller to verify via /api/assets/finalize.
  if (await privateBlobExists(auth.user.id, expectedPath)) {
    return bad(
      "upload_exists_unfinalized",
      "This file is already uploaded in private storage. Complete verification via /api/assets/finalize.",
      409,
    );
  }

  // Always signed with `allowOverwrite: false` so a pre-finalize credential can never replace verified bytes.
  const signed = await createPrivateSignedUpload(auth.user.id, expectedPath, {
    allowedContentTypes: [normalizedMime],
    maximumSizeInBytes: Math.min(size, maxBytes),
  });

  return NextResponse.json(
    {
      type: "blob.generate-presigned-url",
      presignedUrlPayload: signed.presignedUrlPayload,
      validUntil: signed.validUntil,
    },
    { headers: noStoreHeaders },
  );
}
