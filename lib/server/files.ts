import { del, list, put } from "@vercel/blob";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { DATA_DIR } from "./kv";

/**
 * Larger files (3D models): in Vercel Blob when BLOB_READ_WRITE_TOKEN is set, else under the data folder. The Blob
 * store must be public, because a client's phone loads the models straight from it: Vercel caps a function's reply
 * at 4.5 MB, smaller than many models.
 */

export const hasBlob = () => !!process.env.BLOB_READ_WRITE_TOKEN;
const local = (p: string) => path.join(DATA_DIR, "files", ...p.split("/"));

/** Save a file. Returns its public URL in Blob, or null when it is kept on this computer. */
export async function saveFile(p: string, data: Uint8Array, contentType: string): Promise<string | null> {
  if (hasBlob()) {
    const r = await put(p, Buffer.from(data), { access: "public", addRandomSuffix: false, allowOverwrite: true, contentType });
    return r.url;
  }
  await mkdir(path.dirname(local(p)), { recursive: true });
  await writeFile(local(p), data);
  return null;
}

/** A file kept on this computer (not used with Blob, where the browser loads the URL itself). */
export async function readLocalFile(p: string): Promise<Uint8Array | null> {
  return readFile(local(p)).then((b) => new Uint8Array(b), () => null);
}

export async function blobUrl(p: string): Promise<string | null> {
  if (!hasBlob()) return null;
  const { blobs } = await list({ prefix: p, limit: 1 });
  return blobs.find((b) => b.pathname === p)?.url ?? null;
}

export async function removeFiles(prefix: string): Promise<void> {
  if (hasBlob()) {
    let cursor: string | undefined;
    do {
      const r = await list({ prefix, cursor });
      if (r.blobs.length) await del(r.blobs.map((b) => b.url));
      cursor = r.hasMore ? r.cursor : undefined;
    } while (cursor);
    return;
  }
  await rm(local(prefix), { recursive: true, force: true });
}
