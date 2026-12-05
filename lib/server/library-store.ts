import "server-only";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { summaryOf, type Template, type TemplateSummary } from "../library";
import { db, hasDb } from "./db";
import { DATA_DIR } from "./kv";

/**
 * Owner-scoped reusable event templates.
 * - cloud (`DATABASE_URL` set): stored per authenticated user in Neon (`pd_library_templates`).
 * - local (no `DATABASE_URL`): stored per user in `<DATA_DIR>/library.json`.
 *
 * Note: Private photo & 3D GLB assets live strictly in owner-scoped private storage via `/api/assets*`
 * (Vercel Private Blob / Neon `pd_private_blobs` / `.data/private-files`), never public Blob.
 */

export type LibraryMode = "cloud" | "local";
export const libraryMode = (): LibraryMode => (hasDb() ? "cloud" : "local");

interface LocalOwner {
  templates: Record<string, Template>;
}

const FILE = () => path.join(process.env.HI3D_DATA_DIR || process.env.DATA_DIR || DATA_DIR, "library.json");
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
  const file = FILE();
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await writeFile(tmp, JSON.stringify(all), { mode: 0o600 });
  await rename(tmp, file);
}

const localOwner = async (owner: string): Promise<LocalOwner> => {
  const entry = (await readLocal())[owner];
  return { templates: entry?.templates ?? {} };
};

const changeLocal = (owner: string, f: (o: LocalOwner) => void) =>
  serial(async () => {
    const all = await readLocal();
    const o: LocalOwner = { templates: all[owner]?.templates ?? {} };
    f(o);
    all[owner] = o;
    await writeLocal(all);
  });

export async function resetLibraryLocalForTests(): Promise<void> {
  await serial(async () => {
    await writeLocal({});
  });
}

/* ───────── owner-scoped templates ───────── */

export async function listTemplates(owner: string): Promise<TemplateSummary[]> {
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`SELECT data FROM pd_library_templates WHERE owner = ${owner} ORDER BY updated_at DESC`) as { data: Template }[];
    return rows.map((r) => summaryOf(r.data));
  }
  return Object.values((await localOwner(owner)).templates)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(summaryOf);
}

export async function getTemplate(owner: string, id: string): Promise<Template | null> {
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`SELECT data FROM pd_library_templates WHERE owner = ${owner} AND id = ${id}`) as { data: Template }[];
    return rows[0]?.data ?? null;
  }
  return (await localOwner(owner)).templates[id] ?? null;
}

export async function countTemplates(owner: string, except = ""): Promise<number> {
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`SELECT COUNT(*) AS n FROM pd_library_templates WHERE owner = ${owner} AND id <> ${except}`) as { n: string | number }[];
    return Number(rows[0]?.n ?? 0);
  }
  return Object.keys((await localOwner(owner)).templates).filter((k) => k !== except).length;
}

export async function saveTemplate(owner: string, t: Template): Promise<void> {
  if (hasDb()) {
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
  if (hasDb()) {
    const sql = await db();
    await sql`DELETE FROM pd_library_templates WHERE owner = ${owner} AND id = ${id}`;
    return;
  }
  await changeLocal(owner, (o) => {
    delete o.templates[id];
  });
}
