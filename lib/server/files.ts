import "server-only";
import { del, get, list, put } from "@vercel/blob";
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
 *    Used for private user assets and private Hi3D generated models. Served strictly through
 *    authenticated, ownership-checked server routes.
 */

export const hasBlob = () => !!process.env.BLOB_READ_WRITE_TOKEN;
export const hasPublicBlob = hasBlob;
export const hasPrivateBlob = () => !!process.env.PRIVATE_BLOB_READ_WRITE_TOKEN;

const dataDir = () => process.env.HI3D_DATA_DIR || process.env.DATA_DIR || DATA_DIR;
const localPublic = (p: string) => path.join(dataDir(), "files", ...p.split("/"));
const localPrivate = (p: string) => path.join(dataDir(), "private-files", ...p.split("/"));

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
  if (!ownerUserId || p.includes("..") || p.startsWith("/") || !p.includes(`/${ownerUserId}/`)) {
    throw new Error("Invalid private storage path.");
  }
}

/** Save a private file for an owner. Never touches the public Blob store. */
export async function savePrivateFile(ownerUserId: string, p: string, data: Uint8Array, contentType: string): Promise<void> {
  assertPrivateOwnerPath(ownerUserId, p);
  if (hasPrivateBlob()) {
    await put(p, Buffer.from(data), {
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
    const res = await get(p, { access: "private", token: process.env.PRIVATE_BLOB_READ_WRITE_TOKEN, useCache: false }).catch(() => null);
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

/** Delete a private file strictly for its owner. */
export async function removePrivateFile(ownerUserId: string, p: string): Promise<void> {
  assertPrivateOwnerPath(ownerUserId, p);
  if (hasPrivateBlob()) {
    const { blobs } = await list({ prefix: p, token: process.env.PRIVATE_BLOB_READ_WRITE_TOKEN });
    const exact = blobs.filter((b) => b.pathname === p || b.pathname.startsWith(p.endsWith("/") ? p : `${p}/`));
    if (exact.length) await del(exact.map((b) => b.url), { token: process.env.PRIVATE_BLOB_READ_WRITE_TOKEN });
    return;
  }
  if (hasDb()) {
    const sql = await db();
    await sql`DELETE FROM pd_private_blobs WHERE path = ${p} AND owner_user_id = ${ownerUserId}`;
    return;
  }
  await rm(localPrivate(p), { recursive: true, force: true });
}

export function privateStorageMode(): "private_blob" | "postgres" | "local" {
  if (hasPrivateBlob()) return "private_blob";
  if (hasDb()) return "postgres";
  return "local";
}
