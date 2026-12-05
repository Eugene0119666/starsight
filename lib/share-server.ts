import { createHash } from "node:crypto";
import { ASSET_ID_RE, assetIdFromHash, isGlb, isModelRef, modelAssetIds } from "./assets";
import { db, hasDb } from "./server/db";
import { blobUrl, hasBlob, readLocalFile, removeFiles, saveFile } from "./server/files";
import type { Feedback, Item, WeddingEvent } from "./types";

/**
 * Shared proposals, so a client can open the link on a phone and their response reaches the planner.
 *
 * Two places to keep them:
 * - In Postgres when DATABASE_URL is set (needed on Vercel, where memory is not kept between requests). Their 3D
 *   models go to Vercel Blob when BLOB_READ_WRITE_TOKEN is set (the browser uploads them straight there), else to the
 *   data folder on this computer.
 * - Otherwise in the memory of the running server: cleared on restart, fine for a laptop demo and for the tests.
 */

export interface ShareSnapshot {
  event: WeddingEvent;
  items: Item[];
  feedback: Feedback[];
  updatedAt: number;
}

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
export const TOKEN_RE = /^[A-Za-z0-9-]{16,128}$/;
/** Under Vercel's 4.5 MB limit on a request body. */
export const MAX_BODY_BYTES = 4_000_000;
export const MAX_SHARES = 500;
export const MAX_FEEDBACK = 200;
/** A shared model may be up to 30 MB; all of them together (in memory) up to 300 MB, oldest dropped first. */
export const MAX_MODEL_BYTES = 30 * 1024 * 1024;
export const MAX_MODELS_TOTAL = 300 * 1024 * 1024;

/** How the planner's browser sends a model: straight to Blob (on Vercel), or in a PUT to this server. */
export const modelUpload = (): "blob" | "direct" => (hasDb() && hasBlob() ? "blob" : "direct");
export const modelPath = (slug: string, id: string) => `share-models/${slug}/${id}.glb`;

/* ───────── pure rules ───────── */

const fbKey = (f: Feedback) => `${f.at}|${f.name}|${f.decision}`;

/** Both lists of responses, each once, oldest first, at most MAX_FEEDBACK. */
export function mergeResponses(a: Feedback[], b: Feedback[]): Feedback[] {
  const seen = new Set<string>();
  return [...a, ...b]
    .filter((f) => (seen.has(fbKey(f)) ? false : (seen.add(fbKey(f)), true)))
    .sort((x, y) => x.at - y.at)
    .slice(-MAX_FEEDBACK);
}

/** What the client sees: the event without the planner's private inspiration photo, and only the items it uses. */
function snapshotOf(event: WeddingEvent, items: Item[], feedback: Feedback[], updatedAt: number): ShareSnapshot {
  const used = new Set(event.placements.map((p) => p.itemId));
  // the client page loads the venue model, so only a built-in file or an uploaded asset is kept
  const venueModel = typeof event.space.venueModel === "string" && isModelRef(event.space.venueModel) ? event.space.venueModel : null;
  return { event: { ...event, space: { ...event.space, venueModel }, referenceImage: null, feedback }, items: items.filter((i) => used.has(i.id)), feedback, updatedAt };
}

/** Uploaded models the page shows: the items' models and the venue model. */
export const usedModelIds = (snap: Pick<ShareSnapshot, "event" | "items">) => modelAssetIds([...snap.items, { modelUrl: snap.event.space?.venueModel ?? null }]);

const tokenHash = (t: string) => createHash("sha256").update(`protodrop-share:${t}`).digest("hex");
const validToken = (t: string | null): t is string => !!t && TOKEN_RE.test(t);

/** The checks every stored model passes: a GLB, not too large, and the exact bytes the asset id names. */
export function checkModelBytes(id: string, data: Uint8Array): "ok" | "too_large" | "not_glb" | "wrong_hash" {
  if (data.length > MAX_MODEL_BYTES) return "too_large";
  if (!isGlb(data)) return "not_glb";
  if (assetIdFromHash(createHash("sha256").update(data).digest("hex")) !== id) return "wrong_hash";
  return "ok";
}

export type PutModelResult = "ok" | "not_found" | "not_used" | "too_large" | "not_glb" | "wrong_hash" | "not_uploaded";

/* ───────── memory ───────── */

interface Mem {
  shares: Map<string, ShareSnapshot>;
  /** slug → the planner browser's token hash. Only that browser can update or remove the page. */
  owners: Map<string, string>;
  /** "slug/assetId" → a model from the planner's asset library that the proposal uses. */
  models: Map<string, { data: Uint8Array; at: number }>;
}
const g = globalThis as typeof globalThis & { __protodropShareMem?: Mem };
const mem: Mem = (g.__protodropShareMem ??= { shares: new Map(), owners: new Map(), models: new Map() });

/* ───────── shares ───────── */

/** True when this token may write the slug: nobody owns it yet, or the same browser does. */
export async function canWrite(slug: string, token: string | null): Promise<boolean> {
  if (!validToken(token)) return false;
  let owner: string | undefined;
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`SELECT owner FROM pd_shares WHERE slug = ${slug}`) as { owner: string }[];
    owner = rows[0]?.owner;
  } else owner = mem.owners.get(slug);
  return owner === undefined || owner === tokenHash(token);
}

export async function getShare(slug: string): Promise<ShareSnapshot | null> {
  if (!hasDb()) return mem.shares.get(slug) ?? null;
  const sql = await db();
  const rows = (await sql`SELECT snapshot, updated_at FROM pd_shares WHERE slug = ${slug}`) as { snapshot: ShareSnapshot; updated_at: string }[];
  if (!rows[0]) return null;
  const fb = (await sql`SELECT at, name, decision, note FROM pd_share_feedback WHERE slug = ${slug} ORDER BY at`) as { at: string; name: string; decision: Feedback["decision"]; note: string }[];
  const feedback = fb.map((f) => ({ at: Number(f.at), name: f.name, decision: f.decision, note: f.note })).slice(-MAX_FEEDBACK);
  const s = rows[0].snapshot;
  return { ...s, event: { ...s.event, feedback }, feedback, updatedAt: Math.max(Number(rows[0].updated_at), feedback.at(-1)?.at ?? 0) };
}

/** Publish or update. Responses that reached the server stay, even if the planner's copy has not picked them up yet. */
export async function putShare(slug: string, event: WeddingEvent, items: Item[], token: string): Promise<ShareSnapshot> {
  const now = Date.now();
  if (!hasDb()) {
    const prev = mem.shares.get(slug);
    if (!prev && mem.shares.size >= MAX_SHARES) {
      // drop the page that has gone longest without a change
      const oldest = [...mem.shares.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt)[0]?.[0];
      if (oldest) await deleteShare(oldest);
    }
    const snap = snapshotOf(event, items, mergeResponses(prev?.feedback ?? [], event.feedback ?? []), now);
    mem.shares.set(slug, snap);
    mem.owners.set(slug, tokenHash(token));
    const keep = new Set(usedModelIds(snap));
    for (const k of [...mem.models.keys()]) if (k.startsWith(`${slug}/`) && !keep.has(k.slice(slug.length + 1))) mem.models.delete(k);
    return snap;
  }

  const sql = await db();
  const stored = snapshotOf(event, items, [], now);
  const owner = tokenHash(token);
  await sql`INSERT INTO pd_shares (slug, owner, snapshot, updated_at) VALUES (${slug}, ${owner}, ${JSON.stringify(stored)}, ${now})
            ON CONFLICT (slug) DO UPDATE SET owner = ${owner}, snapshot = ${JSON.stringify(stored)}, updated_at = ${now}`;
  for (const f of (event.feedback ?? []).slice(-MAX_FEEDBACK)) {
    await sql`INSERT INTO pd_share_feedback (slug, at, name, decision, note) VALUES (${slug}, ${f.at}, ${f.name}, ${f.decision}, ${f.note}) ON CONFLICT DO NOTHING`;
  }
  const extra = (await sql`SELECT slug FROM pd_shares ORDER BY updated_at DESC OFFSET ${MAX_SHARES}`) as { slug: string }[];
  for (const r of extra) await deleteShare(r.slug);
  // models the proposal no longer uses are dropped
  const keep = new Set(usedModelIds(stored));
  const rows = (await sql`SELECT id FROM pd_share_models WHERE slug = ${slug}`) as { id: string }[];
  for (const r of rows.filter((r) => !keep.has(r.id))) {
    await sql`DELETE FROM pd_share_models WHERE slug = ${slug} AND id = ${r.id}`;
    await removeFiles(modelPath(slug, r.id)).catch(() => {});
  }
  return (await getShare(slug))!;
}

export async function deleteShare(slug: string): Promise<boolean> {
  if (!hasDb()) {
    mem.owners.delete(slug);
    for (const k of [...mem.models.keys()]) if (k.startsWith(`${slug}/`)) mem.models.delete(k);
    return mem.shares.delete(slug);
  }
  const sql = await db();
  const r = (await sql`DELETE FROM pd_shares WHERE slug = ${slug} RETURNING slug`) as unknown[];
  await sql`DELETE FROM pd_share_feedback WHERE slug = ${slug}`;
  await sql`DELETE FROM pd_share_models WHERE slug = ${slug}`;
  await removeFiles(`share-models/${slug}/`).catch(() => {});
  return r.length > 0;
}

export async function addShareFeedback(slug: string, f: Omit<Feedback, "at">): Promise<ShareSnapshot | null> {
  const entry: Feedback = { ...f, at: Date.now() };
  if (!hasDb()) {
    const snap = mem.shares.get(slug);
    if (!snap) return null;
    snap.feedback = [...snap.feedback, entry].slice(-MAX_FEEDBACK);
    snap.event = { ...snap.event, feedback: snap.feedback };
    snap.updatedAt = entry.at;
    return snap;
  }
  const sql = await db();
  const exists = (await sql`SELECT 1 FROM pd_shares WHERE slug = ${slug}`) as unknown[];
  if (!exists.length) return null;
  await sql`INSERT INTO pd_share_feedback (slug, at, name, decision, note) VALUES (${slug}, ${entry.at}, ${entry.name}, ${entry.decision}, ${entry.note}) ON CONFLICT DO NOTHING`;
  await sql`DELETE FROM pd_share_feedback WHERE slug = ${slug} AND at < (SELECT min(at) FROM (SELECT at FROM pd_share_feedback WHERE slug = ${slug} ORDER BY at DESC LIMIT ${MAX_FEEDBACK}) AS recent)`;
  return getShare(slug);
}

/* ───────── models the proposal uses ───────── */

/** Uploaded models the proposal uses that the server does not have yet. */
export async function missingModels(slug: string): Promise<string[]> {
  const snap = await getShare(slug);
  if (!snap) return [];
  const want = usedModelIds(snap);
  if (!hasDb()) return want.filter((id) => !mem.models.has(`${slug}/${id}`));
  const sql = await db();
  const have = new Set(((await sql`SELECT id FROM pd_share_models WHERE slug = ${slug}`) as { id: string }[]).map((r) => r.id));
  return want.filter((id) => !have.has(id));
}

/** May this browser send this model for this page? The page must exist, belong to it, and use the model. */
export async function mayAddModel(slug: string, id: string, token: string | null): Promise<"ok" | "not_found" | "not_owner" | "not_used"> {
  const snap = ASSET_ID_RE.test(id) ? await getShare(slug) : null;
  if (!snap) return "not_found";
  if (!(await canWrite(slug, token))) return "not_owner";
  return usedModelIds(snap).includes(id) ? "ok" : "not_used";
}

/** Where a client's phone gets the model: the bytes (memory, data folder) or a Blob URL to go to. */
export async function getModel(slug: string, id: string): Promise<{ data: Uint8Array } | { url: string } | null> {
  if (!hasDb()) {
    const m = mem.models.get(`${slug}/${id}`);
    if (!m) return null;
    m.at = Date.now();
    return { data: m.data };
  }
  const sql = await db();
  const rows = (await sql`SELECT url FROM pd_share_models WHERE slug = ${slug} AND id = ${id}`) as { url: string }[];
  if (!rows[0]) return null;
  if (rows[0].url) return { url: rows[0].url };
  const data = await readLocalFile(modelPath(slug, id));
  return data ? { data } : null;
}

async function record(slug: string, id: string, url: string, bytes: number) {
  const sql = await db();
  await sql`INSERT INTO pd_share_models (slug, id, url, bytes, at) VALUES (${slug}, ${id}, ${url}, ${bytes}, ${Date.now()})
                     ON CONFLICT (slug, id) DO UPDATE SET url = ${url}, bytes = ${bytes}, at = ${Date.now()}`;
}

/**
 * Keep a model sent in a PUT. Only models the page's items point at are taken, and the bytes must hash to the asset
 * id, so the link can only ever serve the file the planner picked.
 */
export async function putModel(slug: string, id: string, data: Uint8Array): Promise<PutModelResult> {
  const snap = ASSET_ID_RE.test(id) ? await getShare(slug) : null;
  if (!snap) return "not_found";
  if (!usedModelIds(snap).includes(id)) return "not_used";
  const check = checkModelBytes(id, data);
  if (check !== "ok") return check;
  if (hasDb()) {
    const url = await saveFile(modelPath(slug, id), data, "model/gltf-binary");
    await record(slug, id, url ?? "", data.length);
    return "ok";
  }
  mem.models.set(`${slug}/${id}`, { data, at: Date.now() });
  let total = 0;
  for (const m of mem.models.values()) total += m.data.length;
  for (const [k, m] of [...mem.models.entries()].sort((a, b) => a[1].at - b[1].at)) {
    if (total <= MAX_MODELS_TOTAL) break;
    if (k === `${slug}/${id}`) continue;
    mem.models.delete(k);
    total -= m.data.length;
  }
  return "ok";
}

/** After the browser uploaded a model straight to Blob: check the file there, then list it for the page. */
export async function confirmBlobModel(slug: string, id: string): Promise<PutModelResult> {
  const snap = ASSET_ID_RE.test(id) ? await getShare(slug) : null;
  if (!snap) return "not_found";
  if (!usedModelIds(snap).includes(id)) return "not_used";
  const url = await blobUrl(modelPath(slug, id));
  if (!url) return "not_uploaded";
  const r = await fetch(url, { cache: "no-store" }).catch(() => null);
  const data = r?.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  if (!data) return "not_uploaded";
  const check = checkModelBytes(id, data);
  if (check !== "ok") {
    await removeFiles(modelPath(slug, id)).catch(() => {});
    return check;
  }
  await record(slug, id, url, data.length);
  return "ok";
}

/** Minimal shape check for a published event sent by the planner's browser. */
export function isEventPayload(x: unknown, slug: string): x is WeddingEvent {
  if (!x || typeof x !== "object") return false;
  const e = x as Partial<WeddingEvent>;
  return (
    typeof e.id === "string" &&
    typeof e.couple === "string" &&
    !!e.share &&
    e.share.slug === slug &&
    Array.isArray(e.placements) &&
    Array.isArray(e.lines) &&
    !!e.space &&
    typeof e.space.widthCm === "number"
  );
}
