import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { db, hasDb } from "./db";

/**
 * Small values that must outlive one request: the Hi3D sign-in and the prices Hi3D quoted. In Postgres when there
 * is one (every serverless instance sees the same values), else in one JSON file under the data folder.
 */

export const DATA_DIR = process.env.HI3D_DATA_DIR || process.env.DATA_DIR || path.join(process.cwd(), ".data");
const FILE = path.join(DATA_DIR, "kv.json");

let chain: Promise<unknown> = Promise.resolve();
/** File writes one at a time, so two requests cannot lose each other's change. */
const serial = <T,>(f: () => Promise<T>): Promise<T> => {
  const run = chain.then(f, f);
  chain = run.catch(() => {});
  return run;
};

async function readAll(): Promise<Record<string, string>> {
  try {
    return JSON.parse(await readFile(FILE, "utf8")) as Record<string, string>;
  } catch {
    return {};
  }
}

async function writeAll(all: Record<string, string>) {
  await mkdir(DATA_DIR, { recursive: true });
  // a temp name of its own, so two writers (parallel test files, two dev requests) never rename the same file
  const tmp = `${FILE}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(tmp, JSON.stringify(all), { mode: 0o600 });
  await rename(tmp, FILE);
}

export async function kvGet(key: string): Promise<string | null> {
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`SELECT value FROM pd_kv WHERE key = ${key}`) as { value: string }[];
    return rows[0]?.value ?? null;
  }
  return (await readAll())[key] ?? null;
}

export async function kvSet(key: string, value: string): Promise<void> {
  if (hasDb()) {
    const now = Date.now();
    const sql = await db();
    await sql`INSERT INTO pd_kv (key, value, updated_at) VALUES (${key}, ${value}, ${now}) ON CONFLICT (key) DO UPDATE SET value = ${value}, updated_at = ${now}`;
    return;
  }
  await serial(async () => writeAll({ ...(await readAll()), [key]: value }));
}

/** Read and remove in one step, so a value can be used once only, even by two requests at the same moment. */
export async function kvTake(key: string): Promise<string | null> {
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`DELETE FROM pd_kv WHERE key = ${key} RETURNING value`) as { value: string }[];
    return rows[0]?.value ?? null;
  }
  return serial(async () => {
    const all = await readAll();
    const v = all[key] ?? null;
    if (v !== null) {
      delete all[key];
      await writeAll(all);
    }
    return v;
  });
}

/** Remove keys that start with this prefix and were last written before the given time (in the file: values are JSON with `at`). */
export async function kvSweep(prefix: string, before: number): Promise<void> {
  if (hasDb()) {
    const sql = await db();
    await sql`DELETE FROM pd_kv WHERE key LIKE ${`${prefix}%`} AND updated_at < ${before}`;
    return;
  }
  await serial(async () => {
    const all = await readAll();
    let changed = false;
    for (const [k, v] of Object.entries(all)) {
      if (!k.startsWith(prefix)) continue;
      const at = Number((JSON.parse(v) as { at?: unknown }).at ?? 0);
      if (at < before) {
        delete all[k];
        changed = true;
      }
    }
    if (changed) await writeAll(all);
  });
}
