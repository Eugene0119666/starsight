import "server-only";
import {
  del,
  get,
  head,
  issueSignedToken,
  list,
  presignUrl,
  put,
  type PresignedUrlPayload,
} from "@vercel/blob";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { db, hasDb } from "./db";
import { DATA_DIR } from "./kv";

/**
 * Storage for larger files (3D models and uploaded assets), strictly separated by visibility:
 *
 * 1. Public share storage (BLOB_READ_WRITE_TOKEN -> Vercel PUBLIC Blob, or .data/files locally):
 *    Used ONLY for explicitly published guest proposal 3D models (`share-models/<slug>/<id>.glb`).
 *    Never used for private planner drafts, private assets, or Hi3D task outputs.
 *
 * 2. Private owner storage (PRIVATE_BLOB_READ_WRITE_TOKEN -> Vercel PRIVATE Blob with `access: "private"`,
 *    else Neon `pd_private_blobs` when DATABASE_URL is set, else `.data/private-files` locally):
 *    Used for private user assets and private Hi3D generated models.
 *    - On Vercel with `PRIVATE_BLOB_READ_WRITE_TOKEN`, large files (above Vercel's 4.5 MB function body limit)
 *      use narrowly scoped `@vercel/blob` 2.9 private signed URLs (`issueSignedToken` + `presignUrl`) for both
 *      direct browser PUT/multipart upload and short-lived owner-checked GET downloads.
 *    - Locally / without a Private Blob store, retains the simple direct multipart upload & binary stream path.
 */

export const hasBlob = () => !!process.env.BLOB_READ_WRITE_TOKEN;
export const hasPublicBlob = hasBlob;
export const hasPrivateBlob = () => !!process.env.PRIVATE_BLOB_READ_WRITE_TOKEN;
export const privateAssetUploadMode = (): "presigned" | "direct" => (hasPrivateBlob() ? "presigned" : "direct");

const dataDir = () => process.env.HI3D_DATA_DIR || process.env.DATA_DIR || DATA_DIR;
const localPublic = (p: string) => path.join(dataDir(), "files", ...p.split("/"));
const localPrivate = (p: string) => path.join(dataDir(), "private-files", ...p.split("/"));

/* ───────── private blob SDK driver (injectable for mocked tests without live Vercel Blob) ───────── */

export interface PrivateBlobDriver {
  put: typeof put;
  get: typeof get;
  head: typeof head;
  del: typeof del;
  list: typeof list;
  issueSignedToken: typeof issueSignedToken;
  presignUrl: typeof presignUrl;
}

const defaultPrivateBlobDriver: PrivateBlobDriver = {
  put,
  get,
  head,
  del,
  list,
  issueSignedToken,
  presignUrl,
};

let privateBlobDriver: PrivateBlobDriver = defaultPrivateBlobDriver;

/** Test-only hook to exercise the private signed URL upload/read/verification flow locally without live Blob calls. */
export function setPrivateBlobDriverForTests(driver: Partial<PrivateBlobDriver> | null) {
  privateBlobDriver = driver ? { ...defaultPrivateBlobDriver, ...driver } : defaultPrivateBlobDriver;
}

/* ───────── published guest assets (public Blob or local files) ───────── */

/** Save an explicitly published guest file. Returns its public URL in Blob, or null when kept locally. */
export async function saveFile(p: string, data: Uint8Array, contentType: string): Promise<string | null> {
  if (hasPublicBlob()) {
    const r = await put(p, Buffer.from(data), {
      access: "public",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType,
      token: process.env.BLOB_READ_WRITE_TOKEN,
    });
    return r.url;
  }
  await mkdir(path.dirname(localPublic(p)), { recursive: true });
  await writeFile(localPublic(p), data);
  return null;
}

/** Read a published file kept locally (not used with Blob, where the guest loads the Blob URL). */
export async function readLocalFile(p: string): Promise<Uint8Array | null> {
  return readFile(localPublic(p)).then((b) => new Uint8Array(b), () => null);
}

export async function blobUrl(p: string): Promise<string | null> {
  if (!hasPublicBlob()) return null;
  const { blobs } = await list({ prefix: p, limit: 1, token: process.env.BLOB_READ_WRITE_TOKEN });
  return blobs.find((b) => b.pathname === p)?.url ?? null;
}

export async function removeFiles(prefix: string): Promise<void> {
  if (hasPublicBlob()) {
    let cursor: string | undefined;
    do {
      const r = await list({ prefix, cursor, token: process.env.BLOB_READ_WRITE_TOKEN });
      if (r.blobs.length) await del(r.blobs.map((b) => b.url), { token: process.env.BLOB_READ_WRITE_TOKEN });
      cursor = r.hasMore ? r.cursor : undefined;
    } while (cursor);
    return;
  }
  await rm(localPublic(prefix), { recursive: true, force: true });
}

/* ───────── private owner-scoped assets (NEVER written to public Blob) ───────── */

async function streamToBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function assertPrivateOwnerPath(ownerUserId: string, p: string) {
  if (!ownerUserId || p.includes("..") || p.startsWith("/") || p.includes("*") || !p.includes(`/${ownerUserId}/`)) {
    throw new Error("Invalid private storage path.");
  }
}

/** Save a private file for an owner. Never touches the public Blob store. */
export async function savePrivateFile(ownerUserId: string, p: string, data: Uint8Array, contentType: string): Promise<void> {
  assertPrivateOwnerPath(ownerUserId, p);
  if (hasPrivateBlob()) {
    await privateBlobDriver.put(p, Buffer.from(data), {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType,
      token: process.env.PRIVATE_BLOB_READ_WRITE_TOKEN,
    });
    return;
  }
  if (hasDb()) {
    const sql = await db();
    const now = Date.now();
    const b64 = Buffer.from(data).toString("base64");
    await sql`INSERT INTO pd_private_blobs (path, owner_user_id, content_type, bytes, data_base64, updated_at)
              VALUES (${p}, ${ownerUserId}, ${contentType}, ${data.length}, ${b64}, ${now})
              ON CONFLICT (path) DO UPDATE
              SET owner_user_id = ${ownerUserId}, content_type = ${contentType}, bytes = ${data.length}, data_base64 = ${b64}, updated_at = ${now}`;
    return;
  }
  await mkdir(path.dirname(localPrivate(p)), { recursive: true });
  await writeFile(localPrivate(p), data, { mode: 0o600 });
}

/** Read a private file strictly for its owner. */
export async function readPrivateFile(ownerUserId: string, p: string): Promise<Uint8Array | null> {
  assertPrivateOwnerPath(ownerUserId, p);
  if (hasPrivateBlob()) {
    const res = await privateBlobDriver
      .get(p, { access: "private", token: process.env.PRIVATE_BLOB_READ_WRITE_TOKEN, useCache: false })
      .catch(() => null);
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    return streamToBytes(res.stream);
  }
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`SELECT data_base64 FROM pd_private_blobs WHERE path = ${p} AND owner_user_id = ${ownerUserId}`) as { data_base64: string }[];
    if (!rows[0]) return null;
    return new Uint8Array(Buffer.from(rows[0].data_base64, "base64"));
  }
  return readFile(localPrivate(p)).then((b) => new Uint8Array(b), () => null);
}

/** Check whether a private blob object exists for this owner without buffering its contents. */
export async function privateBlobExists(ownerUserId: string, p: string): Promise<boolean> {
  assertPrivateOwnerPath(ownerUserId, p);
  if (!hasPrivateBlob()) return false;
  const meta = await privateBlobDriver.head(p, { token: process.env.PRIVATE_BLOB_READ_WRITE_TOKEN }).catch(() => null);
  return !!meta;
}

/** Open a private blob stream directly for streaming server-side verification before finalizing metadata. */
export async function openPrivateBlobStream(
  ownerUserId: string,
  p: string,
): Promise<{ stream: ReadableStream<Uint8Array>; size: number; contentType: string } | null> {
  assertPrivateOwnerPath(ownerUserId, p);
  if (!hasPrivateBlob()) return null;
  let res: Awaited<ReturnType<typeof get>>;
  try {
    res = await privateBlobDriver.get(p, {
      access: "private",
      token: process.env.PRIVATE_BLOB_READ_WRITE_TOKEN,
      useCache: false,
    });
  } catch (e) {
    const name = e instanceof Error ? e.name : "";
    const msg = e instanceof Error ? e.message : "";
    if (name === "BlobNotFoundError" || /does not exist|not found/i.test(msg)) {
      return null;
    }
    throw e;
  }
  if (!res || res.statusCode !== 200 || !res.stream) return null;
  return {
    stream: res.stream,
    size: res.blob.size,
    contentType: res.blob.contentType,
  };
}

/** Delete a private file strictly for its owner. */
export async function removePrivateFile(ownerUserId: string, p: string): Promise<void> {
  assertPrivateOwnerPath(ownerUserId, p);
  if (hasPrivateBlob()) {
    const { blobs } = await privateBlobDriver.list({ prefix: p, token: process.env.PRIVATE_BLOB_READ_WRITE_TOKEN });
    const exact = blobs.filter((b) => b.pathname === p || b.pathname.startsWith(p.endsWith("/") ? p : `${p}/`));
    if (exact.length) {
      await privateBlobDriver.del(
        exact.map((b) => b.url),
        { token: process.env.PRIVATE_BLOB_READ_WRITE_TOKEN },
      );
    }
    return;
  }
  if (hasDb()) {
    const sql = await db();
    await sql`DELETE FROM pd_private_blobs WHERE path = ${p} AND owner_user_id = ${ownerUserId}`;
    return;
  }
  await rm(localPrivate(p), { recursive: true, force: true });
}

/* ───────── narrowly scoped private signed URLs (@vercel/blob 2.9) ───────── */

const DEFAULT_UPLOAD_TTL_MS = 5 * 60_000;
const MAX_UPLOAD_TTL_MS = 10 * 60_000;
const DEFAULT_READ_TTL_MS = 60_000;
const MAX_READ_TTL_MS = 5 * 60_000;

/** Extract `PresignedUrlPayload` (`delegationToken`, `signature`, signed `vercel-blob-*` params) from `presignUrl()`. */
export function extractPresignedUrlPayload(presignedUrl: string): PresignedUrlPayload {
  const u = new URL(presignedUrl);
  const delegationToken = u.searchParams.get("vercel-blob-delegation") ?? "";
  const signature = u.searchParams.get("vercel-blob-signature") ?? "";
  if (!delegationToken || !signature) {
    throw new Error("Presigned URL is missing delegation token or signature.");
  }
  const params: Record<string, string> = {};
  for (const [k, v] of u.searchParams.entries()) {
    if (k.startsWith("vercel-blob-") && k !== "vercel-blob-delegation" && k !== "vercel-blob-signature") {
      params[k] = v;
    }
  }
  return { delegationToken, signature, params };
}

/**
 * Issue a narrowly scoped private signed upload payload for ONE exact owner-scoped pathname,
 * restricted strictly to `put`, bounded by `maximumSizeInBytes`, `allowedContentTypes`, `allowOverwrite: false`,
 * and short TTL.
 *
 * `allowOverwrite` is always `false` so a pre-finalize upload credential can never overwrite already-uploaded
 * or already-verified bytes at `pathname`.
 *
 * Used with `@vercel/blob/client`'s `uploadPresigned()` so large GLBs (> 4.5 MB) upload directly to
 * Vercel Private Blob without hitting the Vercel function request body limit.
 */
export async function createPrivateSignedUpload(
  ownerUserId: string,
  pathname: string,
  opts: {
    allowedContentTypes: string[];
    maximumSizeInBytes: number;
    ttlMs?: number;
  },
): Promise<{ presignedUrl: string; presignedUrlPayload: PresignedUrlPayload; validUntil: number }> {
  assertPrivateOwnerPath(ownerUserId, pathname);
  if (!hasPrivateBlob()) {
    throw new Error("Private Blob store is not configured.");
  }
  const ttl = Math.min(MAX_UPLOAD_TTL_MS, Math.max(30_000, opts.ttlMs ?? DEFAULT_UPLOAD_TTL_MS));
  const validUntil = Date.now() + ttl;

  const signedToken = await privateBlobDriver.issueSignedToken({
    token: process.env.PRIVATE_BLOB_READ_WRITE_TOKEN,
    pathname,
    operations: ["put"],
    validUntil,
    allowedContentTypes: opts.allowedContentTypes,
    maximumSizeInBytes: opts.maximumSizeInBytes,
  });

  const { presignedUrl } = await privateBlobDriver.presignUrl(signedToken, {
    operation: "put",
    access: "private",
    pathname,
    validUntil,
    allowedContentTypes: opts.allowedContentTypes,
    maximumSizeInBytes: opts.maximumSizeInBytes,
    addRandomSuffix: false,
    allowOverwrite: false,
  });

  return {
    presignedUrl,
    presignedUrlPayload: extractPresignedUrlPayload(presignedUrl),
    validUntil,
  };
}

/**
 * Issue a short-lived (60 s default) narrowly scoped private signed GET URL for ONE exact owner-scoped pathname.
 * Allows the authenticated owner's browser / Three.js GLTFLoader to download > 4.5 MB private GLBs directly
 * from Vercel Private Blob without routing large payloads through the Vercel function response body.
 */
export async function createPrivateSignedReadUrl(
  ownerUserId: string,
  pathname: string,
  ttlMs = DEFAULT_READ_TTL_MS,
): Promise<{ presignedUrl: string; validUntil: number }> {
  assertPrivateOwnerPath(ownerUserId, pathname);
  if (!hasPrivateBlob()) {
    throw new Error("Private Blob store is not configured.");
  }
  const ttl = Math.min(MAX_READ_TTL_MS, Math.max(15_000, ttlMs));
  const validUntil = Date.now() + ttl;

  const signedToken = await privateBlobDriver.issueSignedToken({
    token: process.env.PRIVATE_BLOB_READ_WRITE_TOKEN,
    pathname,
    operations: ["get"],
    validUntil,
  });

  const { presignedUrl } = await privateBlobDriver.presignUrl(signedToken, {
    operation: "get",
    access: "private",
    pathname,
    validUntil,
    useCache: false,
  });

  return { presignedUrl, validUntil };
}

export function privateStorageMode(): "private_blob" | "postgres" | "local" {
  if (hasPrivateBlob()) return "private_blob";
  if (hasDb()) return "postgres";
  return "local";
}
