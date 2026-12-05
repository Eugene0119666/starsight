import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { del } from "@vercel/blob";
import { assetIdFromHash, isGlb } from "../assets";
import { libraryFilePath, libraryMaxBytes, summaryOf, type AssetMeta, type LibraryAsset, type Template, type TemplateSummary } from "../library";
import { db, hasDb } from "./db";
import { hasBlob, readLocalFile, removeFiles, saveFile } from "./files";
import { DATA_DIR } from "./kv";
import { ownerFolder } from "./owner";

/**
 * Where the studio library is kept.
 * - cloud: lists in Neon (pd_library_assets, pd_library_templates), files in Vercel Blob, uploaded by the browser
 *   straight to Blob and checked here. Needs DATABASE_URL and BLOB_READ_WRITE_TOKEN, as on Vercel.
 * - local: one JSON file and the files under the data folder, for a laptop demo. Never mixed with cloud, so a laptop
 *   that shares the Neon database never lists files only it has.
 * - off: on Vercel without both, since its functions keep no files.
 */

export type LibraryMode = "cloud" | "local" | "off";
export const libraryMode = (): LibraryMode => (hasDb() && hasBlob() ? "cloud" : process.env.VERCEL ? "off" : "local");
export const maxLibraryBytes = () => libraryMaxBytes(process.env.LIBRARY_MAX_MB);

/** The file is the one its id names (the start of its SHA-256), and a model is a GLB. */
export function checkFile(id: string, kind: "photo" | "model", data: Uint8Array): "ok" | "not_glb" | "wrong_hash" {
  if (kind === "model" && !isGlb(data)) return "not_glb";
  return assetIdFromHash(createHash("sha256").update(data).digest("hex")) === id ? "ok" : "wrong_hash";
}

export const filePathOf = (owner: string, a: Pick<AssetMeta, "id" | "kind" | "mime">) => libraryFilePath(ownerFolder(owner), a.id, a.kind, a.mime);

/* ───────── local (JSON file) ───────── */

interface LocalOwner {
  assets: Record<string, LibraryAsset>;
  templates: Record<string, Template>;
}
const FILE = () => path.join(DATA_DIR, "library.json");
let chain: Promise<unknown> = Promise.resolve();
const serial = <T,>(f: () => Promise<T>): Promise<T> => {
  const run = chain.then(f, f);
  chain = run.catch(() => {});
  return run;
};
async function readLocal(): Promise<Record<string, LocalOwner>> {
  try {
    return JSON.parse(await readFile(FILE(), "utf8")) as Record<string, LocalOwner>;
  } catch {
    return {};
  }
}
async function writeLocal(all: Record<string, LocalOwner>) {
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(`${FILE()}.tmp`, JSON.stringify(all), { mode: 0o600 });
  await rename(`${FILE()}.tmp`, FILE());
}
const localOwner = async (owner: string) => (await readLocal())[owner] ?? { assets: {}, templates: {} };
const changeLocal = (owner: string, f: (o: LocalOwner) => void) =>
  serial(async () => {
    const all = await readLocal();
    const o = all[owner] ?? { assets: {}, templates: {} };
    f(o);
    all[owner] = o;
    await writeLocal(all);
  });

/* ───────── assets ───────── */

type AssetRow = { id: string; kind: "photo" | "model"; name: string; mime: string; bytes: number; thumb: string | null; url: string | null; created_at: string | number };
const fromRow = (r: AssetRow): LibraryAsset => ({ id: r.id, kind: r.kind, name: r.name, mime: r.mime, bytes: r.bytes, thumb: r.thumb, url: r.url, createdAt: Number(r.created_at) });

export async function listAssets(owner: string): Promise<LibraryAsset[]> {
  if (libraryMode() === "cloud") {
    const sql = await db();
    const rows = (await sql`SELECT id, kind, name, mime, bytes, thumb, url, created_at FROM pd_library_assets WHERE owner = ${owner} ORDER BY created_at DESC`) as AssetRow[];
    return rows.map(fromRow);
  }
  return Object.values((await localOwner(owner)).assets).sort((a, b) => b.createdAt - a.createdAt);
}

export async function getAsset(owner: string, id: string): Promise<LibraryAsset | null> {
  if (libraryMode() === "cloud") {
    const sql = await db();
    const rows = (await sql`SELECT id, kind, name, mime, bytes, thumb, url, created_at FROM pd_library_assets WHERE owner = ${owner} AND id = ${id}`) as AssetRow[];
    return rows[0] ? fromRow(rows[0]) : null;
  }
  return (await localOwner(owner)).assets[id] ?? null;
}

/** Bytes the owner's files take, leaving out one asset (the one being replaced). */
export async function usedBytes(owner: string, except = ""): Promise<number> {
  if (libraryMode() === "cloud") {
    const sql = await db();
    const rows = (await sql`SELECT COALESCE(SUM(bytes), 0) AS total FROM pd_library_assets WHERE owner = ${owner} AND id <> ${except}`) as { total: string | number }[];
    return Number(rows[0]?.total ?? 0);
  }
  return Object.values((await localOwner(owner)).assets).reduce((s, a) => (a.id === except ? s : s + a.bytes), 0);
}

export async function saveAsset(owner: string, a: LibraryAsset): Promise<void> {
  if (libraryMode() === "cloud") {
    const sql = await db();
    await sql`INSERT INTO pd_library_assets (owner, id, kind, name, mime, bytes, thumb, url, created_at)
      VALUES (${owner}, ${a.id}, ${a.kind}, ${a.name}, ${a.mime}, ${a.bytes}, ${a.thumb}, ${a.url}, ${a.createdAt})
      ON CONFLICT (owner, id) DO UPDATE SET name = ${a.name}, thumb = ${a.thumb}, url = ${a.url}, bytes = ${a.bytes}, mime = ${a.mime}, kind = ${a.kind}`;
    return;
  }
  await changeLocal(owner, (o) => {
    o.assets[a.id] = a;
  });
}

export async function renameLibraryAsset(owner: string, id: string, name: string): Promise<boolean> {
  if (libraryMode() === "cloud") {
    const sql = await db();
    const rows = (await sql`UPDATE pd_library_assets SET name = ${name} WHERE owner = ${owner} AND id = ${id} RETURNING id`) as unknown[];
    return rows.length > 0;
  }
  let found = false;
  await changeLocal(owner, (o) => {
    if (o.assets[id]) {
      o.assets[id] = { ...o.assets[id], name };
      found = true;
    }
  });
  return found;
}

/** Remove the record and its file. */
export async function removeLibraryAsset(owner: string, id: string): Promise<void> {
  const a = await getAsset(owner, id);
  if (!a) return;
  if (libraryMode() === "cloud") {
    const sql = await db();
    await sql`DELETE FROM pd_library_assets WHERE owner = ${owner} AND id = ${id}`;
    if (a.url) await del(a.url).catch(() => {});
    return;
  }
  await changeLocal(owner, (o) => {
    delete o.assets[id];
  });
  await removeFiles(filePathOf(owner, a)).catch(() => {});
}

/* ───────── files ───────── */

/** A file the browser put in Blob: the URL must be this owner's path in a Blob store, and the bytes what the id names. */
export async function checkUploaded(owner: string, meta: AssetMeta, url: unknown): Promise<"ok" | "bad_url" | "not_uploaded" | "too_large" | "not_glb" | "wrong_hash"> {
  if (typeof url !== "string") return "bad_url";
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "bad_url";
  }
  if (u.protocol !== "https:" || !u.hostname.endsWith(".public.blob.vercel-storage.com") || u.pathname !== `/${filePathOf(owner, meta)}`) return "bad_url";
  const r = await fetch(url, { cache: "no-store" }).catch(() => null);
  const data = r?.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  if (!data) return "not_uploaded";
  if (data.length !== meta.bytes) return "too_large";
  const check = checkFile(meta.id, meta.kind, data);
  if (check !== "ok") await del(url).catch(() => {});
  return check;
}

/** Laptop demo: keep the file under the data folder. */
export async function putLocalFile(owner: string, meta: Pick<AssetMeta, "id" | "kind" | "mime">, data: Uint8Array): Promise<"ok" | "not_glb" | "wrong_hash"> {
  const check = checkFile(meta.id, meta.kind, data);
  if (check !== "ok") return check;
  await saveFile(filePathOf(owner, meta), data, meta.mime);
  return "ok";
}

export const readLibraryFile = (owner: string, a: Pick<AssetMeta, "id" | "kind" | "mime">) => readLocalFile(filePathOf(owner, a));

/* ───────── templates ───────── */

export async function listTemplates(owner: string): Promise<TemplateSummary[]> {
  if (libraryMode() === "cloud") {
    const sql = await db();
    const rows = (await sql`SELECT data FROM pd_library_templates WHERE owner = ${owner} ORDER BY updated_at DESC`) as { data: Template }[];
    return rows.map((r) => summaryOf(r.data));
  }
  return Object.values((await localOwner(owner)).templates)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(summaryOf);
}

export async function getTemplate(owner: string, id: string): Promise<Template | null> {
  if (libraryMode() === "cloud") {
    const sql = await db();
    const rows = (await sql`SELECT data FROM pd_library_templates WHERE owner = ${owner} AND id = ${id}`) as { data: Template }[];
    return rows[0]?.data ?? null;
  }
  return (await localOwner(owner)).templates[id] ?? null;
}

export async function countTemplates(owner: string, except = ""): Promise<number> {
  if (libraryMode() === "cloud") {
    const sql = await db();
    const rows = (await sql`SELECT COUNT(*) AS n FROM pd_library_templates WHERE owner = ${owner} AND id <> ${except}`) as { n: string | number }[];
    return Number(rows[0]?.n ?? 0);
  }
  return Object.keys((await localOwner(owner)).templates).filter((k) => k !== except).length;
}

export async function saveTemplate(owner: string, t: Template): Promise<void> {
  if (libraryMode() === "cloud") {
    const sql = await db();
    const data = JSON.stringify(t);
    await sql`INSERT INTO pd_library_templates (owner, id, name, data, created_at, updated_at)
      VALUES (${owner}, ${t.id}, ${t.name}, ${data}::jsonb, ${t.createdAt}, ${t.updatedAt})
      ON CONFLICT (owner, id) DO UPDATE SET name = ${t.name}, data = ${data}::jsonb, updated_at = ${t.updatedAt}`;
    return;
  }
  await changeLocal(owner, (o) => {
    o.templates[t.id] = t;
  });
}

export async function removeTemplate(owner: string, id: string): Promise<void> {
  if (libraryMode() === "cloud") {
    const sql = await db();
    await sql`DELETE FROM pd_library_templates WHERE owner = ${owner} AND id = ${id}`;
    return;
  }
  await changeLocal(owner, (o) => {
    delete o.templates[id];
  });
}
