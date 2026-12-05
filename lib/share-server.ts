import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { ASSET_ID_RE, assetIdFromHash, isGlb, isModelRef, modelAssetIds } from "./assets";
import { db, hasDb } from "./server/db";
import { blobUrl, hasPublicBlob, readLocalFile, removeFiles, saveFile } from "./server/files";
import type { Feedback, Item, WeddingEvent } from "./types";

/**
 * Shared proposals, so a client can open `/e/[slug]` on a phone and submit approval/changes scoped to
 * the specific published proposal and revision.
 *
 * Ownership model:
 * - New proposals are owned by a server-authenticated user (`ownerUserId`). Only that user may publish,
 *   update, upload published models, or unpublish/delete the slug.
 * - Legacy proposals created before Google OAuth (`ownerUserId === null`) keep their guest read links
 *   working uninterrupted, but reject writes until an authenticated user proves ownership with the
 *   legacy browser token via `claimLegacyShare`. Existing proposals are never handed to another account.
 * - Only explicitly published 3D models (`share-models/<slug>/<id>.glb`) reach public Blob / guest routes.
 */

export interface ShareSnapshot {
  event: WeddingEvent;
  items: Item[];
  feedback: Feedback[];
  updatedAt: number;
  revision: number;
  /** The publishing planner's studio name, added when the guest page reads the link (not stored in the snapshot). */
  studio?: string;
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

/** How the planner's browser sends a published model: straight to public Blob (on Vercel), or in a PUT to this server. */
export const modelUpload = (): "blob" | "direct" => (hasDb() && hasPublicBlob() ? "blob" : "direct");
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

/** What the guest sees: the event without the planner's private inspiration photo, and only the items it uses. */
function snapshotOf(event: WeddingEvent, items: Item[], feedback: Feedback[], updatedAt: number, revision: number): ShareSnapshot {
  const used = new Set(event.placements.map((p) => p.itemId));
  const venueModel = typeof event.space.venueModel === "string" && isModelRef(event.space.venueModel) ? event.space.venueModel : null;
  return {
    event: { ...event, space: { ...event.space, venueModel }, referenceImage: null, feedback },
    items: items.filter((i) => used.has(i.id)),
    feedback,
    updatedAt,
    revision,
  };
}

/** Uploaded models the page shows: the items' models and the venue model. */
export const usedModelIds = (snap: Pick<ShareSnapshot, "event" | "items">) =>
  modelAssetIds([...snap.items, { modelUrl: snap.event.space?.venueModel ?? null }]);

export const tokenHash = (t: string) => createHash("sha256").update(`protodrop-share:${t}`).digest("hex");
export const validToken = (t: string | null | undefined): t is string => !!t && TOKEN_RE.test(t);

function hashesMatch(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/** The checks every stored model passes: a GLB, not too large, and the exact bytes the asset id names. */
export function checkModelBytes(id: string, data: Uint8Array): "ok" | "too_large" | "not_glb" | "wrong_hash" {
  if (data.length > MAX_MODEL_BYTES) return "too_large";
  if (!isGlb(data)) return "not_glb";
  if (assetIdFromHash(createHash("sha256").update(data).digest("hex")) !== id) return "wrong_hash";
  return "ok";
}

export type PutModelResult = "ok" | "not_found" | "not_used" | "too_large" | "not_glb" | "wrong_hash" | "not_uploaded";

/* ───────── memory (when DATABASE_URL is unset) ───────── */

interface MemShareMeta {
  legacyOwnerHash: string;
  ownerUserId: string | null;
  eventId: string | null;
  revision: number;
}

interface Mem {
  shares: Map<string, ShareSnapshot>;
  meta: Map<string, MemShareMeta>;
  models: Map<string, { data: Uint8Array; at: number }>;
}
const g = globalThis as typeof globalThis & { __protodropShareMem2?: Mem };
const mem: Mem = (g.__protodropShareMem2 ??= { shares: new Map(), meta: new Map(), models: new Map() });

export function resetShareMemForTests() {
  mem.shares.clear();
  mem.meta.clear();
  mem.models.clear();
}

/* ───────── ownership lookup ───────── */

export interface ShareOwnerRecord {
  slug: string;
  legacyOwnerHash: string;
  ownerUserId: string | null;
  eventId: string | null;
  revision: number;
}

export async function getShareOwner(slug: string): Promise<ShareOwnerRecord | null> {
  if (!hasDb()) {
    const m = mem.meta.get(slug);
    return m ? { slug, ...m } : null;
  }
  const sql = await db();
  const rows = (await sql`
    SELECT slug, owner, owner_user_id, event_id, revision FROM pd_shares WHERE slug = ${slug}
  `) as { slug: string; owner: string; owner_user_id: string | null; event_id: string | null; revision: number }[];
  const r = rows[0];
  if (!r) return null;
  return {
    slug: r.slug,
    legacyOwnerHash: r.owner,
    ownerUserId: r.owner_user_id,
    eventId: r.event_id,
    revision: Number(r.revision ?? 1),
  };
}

/** Authenticated user ownership check for publishing, updating, uploading models, or deleting a slug. */
export async function canUserWriteShare(
  slug: string,
  userId: string,
): Promise<{ allowed: true; mode: "new" | "owner" } | { allowed: false; reason: "legacy_unclaimed" | "other_owner" }> {
  const existing = await getShareOwner(slug);
  if (!existing) return { allowed: true, mode: "new" };
  if (existing.ownerUserId === null) return { allowed: false, reason: "legacy_unclaimed" };
  if (existing.ownerUserId === userId) return { allowed: true, mode: "owner" };
  return { allowed: false, reason: "other_owner" };
}

/**
 * Explicitly migrate write ownership of a legacy unmigrated share (`ownerUserId === null`) to an authenticated user
 * ONLY after validating cryptographic proof of the legacy owner's browser token.
 * Never reassigns a share already owned by any user account.
 */
export async function claimLegacyShare(
  slug: string,
  userId: string,
  legacyToken: string | null | undefined,
): Promise<{ status: "claimed" | "already_owner" | "not_found" | "already_owned_other" | "invalid_token" }> {
  if (!SLUG_RE.test(slug)) return { status: "not_found" };
  const existing = await getShareOwner(slug);
  if (!existing) return { status: "not_found" };
  if (existing.ownerUserId === userId) return { status: "already_owner" };
  if (existing.ownerUserId !== null) return { status: "already_owned_other" };
  if (!validToken(legacyToken)) return { status: "invalid_token" };

  const expectedHash = tokenHash(legacyToken);
  if (!hashesMatch(expectedHash, existing.legacyOwnerHash)) {
    return { status: "invalid_token" };
  }

  if (hasDb()) {
    const sql = await db();
    const updated = (await sql`
      UPDATE pd_shares
      SET owner_user_id = ${userId}
      WHERE slug = ${slug}
        AND owner_user_id IS NULL
        AND owner = ${expectedHash}
      RETURNING slug
    `) as { slug: string }[];
    if (updated.length > 0) return { status: "claimed" };
    const refreshed = await getShareOwner(slug);
    if (!refreshed) return { status: "not_found" };
    return refreshed.ownerUserId === userId ? { status: "already_owner" } : { status: "already_owned_other" };
  }

  const m = mem.meta.get(slug);
  if (!m) return { status: "not_found" };
  if (m.ownerUserId !== null) return m.ownerUserId === userId ? { status: "already_owner" } : { status: "already_owned_other" };
  if (!hashesMatch(expectedHash, m.legacyOwnerHash)) return { status: "invalid_token" };
  m.ownerUserId = userId;
  return { status: "claimed" };
}

/* ───────── legacy token helpers (retained for unit tests and legacy share creation tests) ───────── */

/** Legacy browser-token check (used only by unit tests of legacy unmigrated rows; HTTP routes enforce user sessions). */
export async function canWrite(slug: string, token: string | null): Promise<boolean> {
  if (!validToken(token)) return false;
  const existing = await getShareOwner(slug);
  if (!existing) return true;
  if (existing.ownerUserId !== null) return false;
  return hashesMatch(tokenHash(token), existing.legacyOwnerHash);
}

/* ───────── shares ───────── */

export async function getShare(slug: string): Promise<ShareSnapshot | null> {
  if (!hasDb()) return mem.shares.get(slug) ?? null;
  const sql = await db();
  const rows = (await sql`SELECT snapshot, updated_at, revision FROM pd_shares WHERE slug = ${slug}`) as {
    snapshot: ShareSnapshot;
    updated_at: string;
    revision: number;
  }[];
  if (!rows[0]) return null;
  const fb = (await sql`
    SELECT at, name, decision, note, revision FROM pd_share_feedback WHERE slug = ${slug} ORDER BY at
  `) as { at: string; name: string; decision: Feedback["decision"]; note: string; revision: number | null }[];
  const feedback: Feedback[] = fb
    .map((f) => ({
      at: Number(f.at),
      name: f.name,
      decision: f.decision,
      note: f.note,
      revision: f.revision !== null && f.revision !== undefined ? Number(f.revision) : 1,
    }))
    .slice(-MAX_FEEDBACK);
  const s = rows[0].snapshot;
  const revision = Number(rows[0].revision ?? s.revision ?? 1);
  return {
    ...s,
    event: { ...s.event, feedback },
    feedback,
    updatedAt: Math.max(Number(rows[0].updated_at), feedback.at(-1)?.at ?? 0),
    revision,
  };
}

async function storeShareInternal(
  slug: string,
  event: WeddingEvent,
  items: Item[],
  ownership: { ownerUserId: string | null; legacyOwnerHash: string },
): Promise<ShareSnapshot> {
  const now = Date.now();
  if (!hasDb()) {
    const prev = mem.shares.get(slug);
    const prevMeta = mem.meta.get(slug);
    if (!prev && mem.shares.size >= MAX_SHARES) {
      const oldest = [...mem.shares.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt)[0]?.[0];
      if (oldest) await deleteShare(oldest);
    }
    const nextRevision = (prevMeta?.revision ?? prev?.revision ?? 0) + 1;
    const snap = snapshotOf(event, items, mergeResponses(prev?.feedback ?? [], event.feedback ?? []), now, nextRevision);
    mem.shares.set(slug, snap);
    mem.meta.set(slug, {
      legacyOwnerHash: ownership.legacyOwnerHash,
      ownerUserId: ownership.ownerUserId,
      eventId: event.id,
      revision: nextRevision,
    });
    const keep = new Set(usedModelIds(snap));
    for (const k of [...mem.models.keys()]) {
      if (k.startsWith(`${slug}/`) && !keep.has(k.slice(slug.length + 1))) mem.models.delete(k);
    }
    return snap;
  }

  const sql = await db();
  const prevRows = (await sql`SELECT revision FROM pd_shares WHERE slug = ${slug}`) as { revision: number }[];
  const nextRevision = (prevRows[0] ? Number(prevRows[0].revision) : 0) + 1;
  const stored = snapshotOf(event, items, [], now, nextRevision);

  await sql`
    INSERT INTO pd_shares (slug, owner, owner_user_id, event_id, revision, snapshot, updated_at)
    VALUES (${slug}, ${ownership.legacyOwnerHash}, ${ownership.ownerUserId}, ${event.id}, ${nextRevision}, ${JSON.stringify(stored)}, ${now})
    ON CONFLICT (slug) DO UPDATE
    SET owner = ${ownership.legacyOwnerHash},
        owner_user_id = ${ownership.ownerUserId},
        event_id = ${event.id},
        revision = pd_shares.revision + 1,
        snapshot = ${JSON.stringify(stored)},
        updated_at = ${now}
  `;
  for (const f of (event.feedback ?? []).slice(-MAX_FEEDBACK)) {
    const rev = typeof f.revision === "number" && f.revision > 0 ? f.revision : nextRevision;
    await sql`
      INSERT INTO pd_share_feedback (slug, at, name, decision, note, revision)
      VALUES (${slug}, ${f.at}, ${f.name}, ${f.decision}, ${f.note}, ${rev})
      ON CONFLICT DO NOTHING
    `;
  }
  const extra = (await sql`SELECT slug FROM pd_shares ORDER BY updated_at DESC OFFSET ${MAX_SHARES}`) as { slug: string }[];
  for (const r of extra) await deleteShare(r.slug);

  const keep = new Set(usedModelIds(stored));
  const rows = (await sql`SELECT id FROM pd_share_models WHERE slug = ${slug}`) as { id: string }[];
  for (const r of rows.filter((x) => !keep.has(x.id))) {
    await sql`DELETE FROM pd_share_models WHERE slug = ${slug} AND id = ${r.id}`;
    await removeFiles(modelPath(slug, r.id)).catch(() => {});
  }
  return (await getShare(slug))!;
}

/** Authenticated publish or update by the owning user. Increments published revision and keeps guest responses. */
export async function putShareForUser(slug: string, event: WeddingEvent, items: Item[], userId: string): Promise<ShareSnapshot> {
  const existing = await getShareOwner(slug);
  if (existing && existing.ownerUserId !== userId) {
    throw new Error("not_owner");
  }
  return storeShareInternal(slug, event, items, {
    ownerUserId: userId,
    legacyOwnerHash: existing?.legacyOwnerHash ?? `user:${userId}`,
  });
}

/** Legacy publish helper (creates an unmigrated legacy share row — used by existing unit tests and legacy migration tests). */
export async function putShare(slug: string, event: WeddingEvent, items: Item[], token: string): Promise<ShareSnapshot> {
  return storeShareInternal(slug, event, items, {
    ownerUserId: null,
    legacyOwnerHash: tokenHash(token),
  });
}

export async function deleteShare(slug: string): Promise<boolean> {
  if (!hasDb()) {
    mem.meta.delete(slug);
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

export async function deleteShareForUser(slug: string, userId: string): Promise<"deleted" | "not_found" | "not_owner"> {
  const owner = await getShareOwner(slug);
  if (!owner) return "not_found";
  if (owner.ownerUserId !== userId) return "not_owner";
  await deleteShare(slug);
  return "deleted";
}

export type AddFeedbackResult =
  | { status: "ok"; snapshot: ShareSnapshot }
  | { status: "not_found" }
  | { status: "stale_revision"; currentRevision: number };

/**
 * Record guest feedback strictly scoped to the specific published proposal AND revision.
 * When `expectedRevision` is supplied and differs from the current published revision, returns `stale_revision`.
 */
export async function addShareFeedbackForRevision(
  slug: string,
  f: Omit<Feedback, "at" | "revision">,
  expectedRevision?: number,
): Promise<AddFeedbackResult> {
  const now = Date.now();
  if (!hasDb()) {
    const snap = mem.shares.get(slug);
    if (!snap) return { status: "not_found" };
    const currentRevision = mem.meta.get(slug)?.revision ?? snap.revision ?? 1;
    if (expectedRevision !== undefined && expectedRevision !== currentRevision) {
      return { status: "stale_revision", currentRevision };
    }
    const entry: Feedback = { ...f, at: now, revision: currentRevision };
    snap.feedback = [...snap.feedback, entry].slice(-MAX_FEEDBACK);
    snap.event = { ...snap.event, feedback: snap.feedback };
    snap.updatedAt = entry.at;
    snap.revision = currentRevision;
    return { status: "ok", snapshot: snap };
  }

  const sql = await db();
  const rows = (await sql`SELECT revision FROM pd_shares WHERE slug = ${slug}`) as { revision: number }[];
  if (!rows[0]) return { status: "not_found" };
  const currentRevision = Number(rows[0].revision ?? 1);
  if (expectedRevision !== undefined && expectedRevision !== currentRevision) {
    return { status: "stale_revision", currentRevision };
  }
  await sql`
    INSERT INTO pd_share_feedback (slug, at, name, decision, note, revision)
    VALUES (${slug}, ${now}, ${f.name}, ${f.decision}, ${f.note}, ${currentRevision})
    ON CONFLICT DO NOTHING
  `;
  await sql`
    DELETE FROM pd_share_feedback
    WHERE slug = ${slug}
      AND at < (SELECT min(at) FROM (SELECT at FROM pd_share_feedback WHERE slug = ${slug} ORDER BY at DESC LIMIT ${MAX_FEEDBACK}) AS recent)
  `;
  const snap = await getShare(slug);
  return snap ? { status: "ok", snapshot: snap } : { status: "not_found" };
}

export async function addShareFeedback(slug: string, f: Omit<Feedback, "at">): Promise<ShareSnapshot | null> {
  const res = await addShareFeedbackForRevision(slug, { name: f.name, decision: f.decision, note: f.note }, f.revision);
  return res.status === "ok" ? res.snapshot : null;
}

/* ───────── published models the proposal explicitly uses ───────── */

/** Uploaded models the published proposal uses that the server does not have yet. */
export async function missingModels(slug: string): Promise<string[]> {
  const snap = await getShare(slug);
  if (!snap) return [];
  const want = usedModelIds(snap);
  if (!hasDb()) return want.filter((id) => !mem.models.has(`${slug}/${id}`));
  const sql = await db();
  const have = new Set(((await sql`SELECT id FROM pd_share_models WHERE slug = ${slug}`) as { id: string }[]).map((r) => r.id));
  return want.filter((id) => !have.has(id));
}

/** May this authenticated user publish this model for this slug? */
export async function mayUserAddModel(slug: string, id: string, userId: string): Promise<"ok" | "not_found" | "not_owner" | "not_used"> {
  const snap = ASSET_ID_RE.test(id) ? await getShare(slug) : null;
  if (!snap) return "not_found";
  const owner = await getShareOwner(slug);
  if (!owner || owner.ownerUserId !== userId) return "not_owner";
  return usedModelIds(snap).includes(id) ? "ok" : "not_used";
}

/** Legacy helper kept for compatibility. */
export async function mayAddModel(slug: string, id: string, token: string | null): Promise<"ok" | "not_found" | "not_owner" | "not_used"> {
  const snap = ASSET_ID_RE.test(id) ? await getShare(slug) : null;
  if (!snap) return "not_found";
  if (!(await canWrite(slug, token))) return "not_owner";
  return usedModelIds(snap).includes(id) ? "ok" : "not_used";
}

/** Where a guest's phone gets an explicitly published model: bytes (memory/local) or a public Blob URL. */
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
  await sql`
    INSERT INTO pd_share_models (slug, id, url, bytes, at)
    VALUES (${slug}, ${id}, ${url}, ${bytes}, ${Date.now()})
    ON CONFLICT (slug, id) DO UPDATE SET url = ${url}, bytes = ${bytes}, at = ${Date.now()}
  `;
}

/**
 * Publish a model for a guest share. Only models explicitly referenced by the published share are accepted,
 * and bytes must match the SHA-256 asset id.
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

/** After the browser uploaded a published share model straight to public Blob: verify its hash before listing it. */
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
