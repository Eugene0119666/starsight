import "server-only";
import { createHash } from "node:crypto";
import {
  ASSET_ID_RE,
  MODEL_MAX_BYTES,
  PHOTO_MAX_BYTES,
  PHOTO_TYPE_RE,
  assetIdFromHash,
  cleanName,
  isGlb,
  modelRefOf,
  tidyAssets,
  type Asset,
  type AssetKind,
} from "./assets";
import { DB_VERSION, normalizeDB, seedDB, withoutRetired, type DB } from "./seed";
import { db, hasDb } from "./server/db";
import {
  createPrivateSignedReadUrl,
  hasPrivateBlob,
  openPrivateBlobStream,
  readPrivateFile,
  removePrivateFile,
  savePrivateFile,
} from "./server/files";
import { readLocalState, withLocalState, type StoredAsset } from "./server/local-state";
import { SLUG_RE, claimLegacyShare, deleteShareForUser, getShare, getShareOwner, mergeResponses, putModel } from "./share-server";
import type { Item, WeddingEvent } from "./types";

/**
 * Owner-scoped planner workspace persistence in Neon Postgres (with local `.data/state.json` fallback).
 *
 * - Events, vendor items, and uploaded private assets are strictly scoped to `owner_user_id`.
 * - A signed-in planner can resume drafts and private assets from any device.
 * - Private uploaded assets are NEVER written to the public Blob store; only explicitly published
 *   models referenced by a published proposal are copied to guest share storage.
 * - Existing browser data (localStorage + IndexedDB + legacy share token) can be imported explicitly
 *   without handing another account's proposals over.
 */

export const RECORD_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

export class WorkspaceError extends Error {
  constructor(
    message: string,
    readonly code: "bad_request" | "not_found" | "forbidden" | "in_use" | "too_large",
    readonly status: number,
  ) {
    super(message);
  }
}

export const privateAssetPath = (ownerUserId: string, assetId: string) => `private-assets/${ownerUserId}/${assetId}`;

/** Create a starter private workspace for a brand-new user (all demo events start unpublished to avoid slug collisions). */
function starterWorkspace(): DB {
  const seeded = seedDB();
  return {
    version: DB_VERSION,
    items: seeded.items,
    events: seeded.events.map((e) => ({
      ...e,
      share: { ...e.share, published: false, publishedAt: null },
    })),
  };
}

/** Load the authenticated user's events and items, initializing their private starter workspace once if brand new. */
export async function getWorkspaceForUser(userId: string): Promise<DB> {
  if (hasDb()) {
    const sql = await db();
    const userRows = (await sql`SELECT workspace_seeded FROM pd_users WHERE id = ${userId}`) as { workspace_seeded: boolean }[];
    const seededAlready = userRows[0]?.workspace_seeded ?? true;

    let eventRows = (await sql`SELECT data FROM pd_events WHERE owner_user_id = ${userId} ORDER BY updated_at DESC`) as { data: WeddingEvent }[];
    let itemRows = (await sql`SELECT data FROM pd_items WHERE owner_user_id = ${userId} ORDER BY created_at DESC`) as { data: Item }[];

    if (!seededAlready && eventRows.length === 0 && itemRows.length === 0) {
      const starter = starterWorkspace();
      for (const it of starter.items) {
        await sql`
          INSERT INTO pd_items (owner_user_id, id, data, created_at, updated_at)
          VALUES (${userId}, ${it.id}, ${JSON.stringify(it)}, ${it.createdAt}, ${it.createdAt})
          ON CONFLICT (owner_user_id, id) DO NOTHING
        `;
      }
      for (const ev of starter.events) {
        await sql`
          INSERT INTO pd_events (owner_user_id, id, data, created_at, updated_at)
          VALUES (${userId}, ${ev.id}, ${JSON.stringify(ev)}, ${ev.createdAt}, ${ev.updatedAt})
          ON CONFLICT (owner_user_id, id) DO NOTHING
        `;
      }
      await sql`UPDATE pd_users SET workspace_seeded = true WHERE id = ${userId}`;
      eventRows = starter.events.map((data) => ({ data }));
      itemRows = starter.items.map((data) => ({ data }));
    }

    const events = await enrichEventsWithShareFeedback(userId, eventRows.map((r) => r.data));
    return withoutRetired({ version: DB_VERSION, events, items: itemRows.map((r) => r.data) });
  }

  const raw = await withLocalState((s) => {
    const u = s.users[userId];
    const userEvents = (s.events[userId] ??= {});
    const userItems = (s.items[userId] ??= {});
    if (u && !u.workspaceSeeded && Object.keys(userEvents).length === 0 && Object.keys(userItems).length === 0) {
      const starter = starterWorkspace();
      for (const it of starter.items) userItems[it.id] = it;
      for (const ev of starter.events) userEvents[ev.id] = ev;
      u.workspaceSeeded = true;
    }
    return {
      events: Object.values(userEvents).sort((a, b) => b.updatedAt - a.updatedAt).map((e) => structuredClone(e)),
      items: Object.values(userItems).sort((a, b) => b.createdAt - a.createdAt).map((i) => structuredClone(i)),
    };
  });

  return withoutRetired({
    version: DB_VERSION,
    events: await enrichEventsWithShareFeedback(userId, raw.events),
    items: raw.items,
  });
}

/** Pull latest client responses from owned published proposals so cross-device reloads always show fresh feedback. */
async function enrichEventsWithShareFeedback(userId: string, events: WeddingEvent[]): Promise<WeddingEvent[]> {
  const out: WeddingEvent[] = [];
  for (const ev of events) {
    if (ev.share.published && ev.share.slug && SLUG_RE.test(ev.share.slug)) {
      const owner = await getShareOwner(ev.share.slug);
      if (owner && owner.ownerUserId === userId) {
        const snap = await getShare(ev.share.slug);
        if (snap?.feedback.length) {
          out.push({ ...ev, feedback: mergeResponses(ev.feedback ?? [], snap.feedback) });
          continue;
        }
      }
    }
    out.push(ev);
  }
  return out;
}

/* ───────── owner-scoped events ───────── */

export async function getEventForUser(userId: string, eventId: string): Promise<WeddingEvent | null> {
  if (!RECORD_ID_RE.test(eventId)) return null;
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`SELECT data FROM pd_events WHERE owner_user_id = ${userId} AND id = ${eventId}`) as { data: WeddingEvent }[];
    return rows[0]?.data ?? null;
  }
  return readLocalState((s) => (s.events[userId]?.[eventId] ? structuredClone(s.events[userId][eventId]) : null));
}

export async function upsertEventForUser(userId: string, ev: WeddingEvent): Promise<WeddingEvent> {
  if (!ev || typeof ev !== "object" || !RECORD_ID_RE.test(ev.id)) {
    throw new WorkspaceError("Invalid event ID.", "bad_request", 400);
  }
  const now = Date.now();
  const normalized: WeddingEvent = {
    ...ev,
    createdAt: typeof ev.createdAt === "number" && ev.createdAt > 0 ? ev.createdAt : now,
    updatedAt: now,
  };
  if (hasDb()) {
    const sql = await db();
    await sql`
      INSERT INTO pd_events (owner_user_id, id, data, created_at, updated_at)
      VALUES (${userId}, ${normalized.id}, ${JSON.stringify(normalized)}, ${normalized.createdAt}, ${normalized.updatedAt})
      ON CONFLICT (owner_user_id, id) DO UPDATE
      SET data = ${JSON.stringify(normalized)}, updated_at = ${normalized.updatedAt}
    `;
    await sql`UPDATE pd_users SET workspace_seeded = true WHERE id = ${userId}`;
    return normalized;
  }
  return withLocalState((s) => {
    (s.events[userId] ??= {})[normalized.id] = structuredClone(normalized);
    if (s.users[userId]) s.users[userId].workspaceSeeded = true;
    return normalized;
  });
}

export async function deleteEventForUser(userId: string, eventId: string): Promise<boolean> {
  if (!RECORD_ID_RE.test(eventId)) return false;
  const existing = await getEventForUser(userId, eventId);
  if (!existing) return false;
  if (existing.share.published && existing.share.slug && SLUG_RE.test(existing.share.slug)) {
    await deleteShareForUser(existing.share.slug, userId).catch(() => {});
  }
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`DELETE FROM pd_events WHERE owner_user_id = ${userId} AND id = ${eventId} RETURNING id`) as unknown[];
    return rows.length > 0;
  }
  return withLocalState((s) => {
    if (!s.events[userId]?.[eventId]) return false;
    delete s.events[userId][eventId];
    return true;
  });
}

/* ───────── owner-scoped items ───────── */

export async function getItemForUser(userId: string, itemId: string): Promise<Item | null> {
  if (!RECORD_ID_RE.test(itemId)) return null;
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`SELECT data FROM pd_items WHERE owner_user_id = ${userId} AND id = ${itemId}`) as { data: Item }[];
    return rows[0]?.data ?? null;
  }
  return readLocalState((s) => (s.items[userId]?.[itemId] ? structuredClone(s.items[userId][itemId]) : null));
}

export async function upsertItemForUser(userId: string, item: Item): Promise<Item> {
  if (!item || typeof item !== "object" || !RECORD_ID_RE.test(item.id)) {
    throw new WorkspaceError("Invalid item ID.", "bad_request", 400);
  }
  const now = Date.now();
  const normalized: Item = {
    ...item,
    createdAt: typeof item.createdAt === "number" && item.createdAt > 0 ? item.createdAt : now,
  };
  if (hasDb()) {
    const sql = await db();
    await sql`
      INSERT INTO pd_items (owner_user_id, id, data, created_at, updated_at)
      VALUES (${userId}, ${normalized.id}, ${JSON.stringify(normalized)}, ${normalized.createdAt}, ${now})
      ON CONFLICT (owner_user_id, id) DO UPDATE
      SET data = ${JSON.stringify(normalized)}, updated_at = ${now}
    `;
    await sql`UPDATE pd_users SET workspace_seeded = true WHERE id = ${userId}`;
    return normalized;
  }
  return withLocalState((s) => {
    (s.items[userId] ??= {})[normalized.id] = structuredClone(normalized);
    if (s.users[userId]) s.users[userId].workspaceSeeded = true;
    return normalized;
  });
}

export async function deleteItemForUser(userId: string, itemId: string): Promise<boolean> {
  if (!RECORD_ID_RE.test(itemId)) return false;
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`DELETE FROM pd_items WHERE owner_user_id = ${userId} AND id = ${itemId} RETURNING id`) as unknown[];
    if (!rows.length) return false;
    // Remove placements pointing at the deleted item in this user's own events
    const eventRows = (await sql`SELECT id, data FROM pd_events WHERE owner_user_id = ${userId}`) as { id: string; data: WeddingEvent }[];
    const now = Date.now();
    for (const r of eventRows) {
      if (r.data.placements.some((p) => p.itemId === itemId)) {
        const next: WeddingEvent = {
          ...r.data,
          placements: r.data.placements.filter((p) => p.itemId !== itemId),
          updatedAt: now,
        };
        await sql`UPDATE pd_events SET data = ${JSON.stringify(next)}, updated_at = ${now} WHERE owner_user_id = ${userId} AND id = ${r.id}`;
      }
    }
    return true;
  }
  return withLocalState((s) => {
    if (!s.items[userId]?.[itemId]) return false;
    delete s.items[userId][itemId];
    for (const ev of Object.values(s.events[userId] ?? {})) {
      if (ev.placements.some((p) => p.itemId === itemId)) {
        ev.placements = ev.placements.filter((p) => p.itemId !== itemId);
        ev.updatedAt = Date.now();
      }
    }
    return true;
  });
}

/* ───────── owner-scoped private assets ───────── */

function toPublicAssetDto(a: {
  id: string;
  kind: AssetKind;
  name: string;
  mime: string;
  bytes: number;
  thumb: string | null;
  createdAt: number;
  venuePriceSen?: number | null;
}): Asset {
  const price = a.venuePriceSen === null || a.venuePriceSen === undefined ? undefined : Number(a.venuePriceSen);
  return {
    id: a.id,
    kind: a.kind,
    name: a.name,
    mime: a.mime,
    bytes: Number(a.bytes),
    thumb: a.thumb,
    createdAt: Number(a.createdAt),
    builtIn: false,
    ...(price === undefined ? {} : { venuePriceSen: price }),
  };
}

const VENUE_PRICE_MAX_SEN = 100_000_000; // RM 1,000,000

/** Set the hire price on one of the user's venue models (whole sen, 0 to RM 1,000,000). */
export async function setAssetVenuePriceForUser(userId: string, assetId: string, priceSen: number): Promise<Asset> {
  if (!ASSET_ID_RE.test(assetId)) throw new WorkspaceError("Asset not found.", "not_found", 404);
  if (!Number.isInteger(priceSen) || priceSen < 0 || priceSen > VENUE_PRICE_MAX_SEN) {
    throw new WorkspaceError("The venue price must be between RM 0 and RM 1,000,000.", "bad_request", 400);
  }
  const now = Date.now();
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`
      UPDATE pd_assets
      SET venue_price_sen = ${priceSen}, updated_at = ${now}
      WHERE owner_user_id = ${userId} AND id = ${assetId} AND kind = 'model'
      RETURNING id, kind, name, mime, bytes, thumb, created_at, venue_price_sen
    `) as { id: string; kind: AssetKind; name: string; mime: string; bytes: number; thumb: string | null; created_at: string; venue_price_sen: number | null }[];
    const r = rows[0];
    if (!r) throw new WorkspaceError("The venue’s 3D model is not in your assets.", "not_found", 404);
    return toPublicAssetDto({ id: r.id, kind: r.kind, name: r.name, mime: r.mime, bytes: Number(r.bytes), thumb: r.thumb, createdAt: Number(r.created_at), venuePriceSen: r.venue_price_sen });
  }
  return withLocalState((s) => {
    const a = s.assets[userId]?.[assetId];
    if (!a || a.kind !== "model") throw new WorkspaceError("The venue’s 3D model is not in your assets.", "not_found", 404);
    a.venuePriceSen = priceSen;
    a.updatedAt = now;
    return toPublicAssetDto(a);
  });
}

export async function listAssetsForUser(userId: string): Promise<Asset[]> {
  const ws = await getWorkspaceForUser(userId);
  const used = new Set<string>([
    ...ws.events.map((e) => e.space.venueModel).filter((v): v is string => typeof v === "string"),
    ...ws.items.map((i) => i.modelUrl).filter((v): v is string => typeof v === "string"),
  ]);
  return tidyAssets(await listStoredAssets(userId), used);
}

async function listStoredAssets(userId: string): Promise<Asset[]> {
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`
      SELECT id, kind, name, mime, bytes, thumb, created_at, venue_price_sen
      FROM pd_assets
      WHERE owner_user_id = ${userId}
      ORDER BY created_at DESC
    `) as { id: string; kind: AssetKind; name: string; mime: string; bytes: number; thumb: string | null; created_at: string; venue_price_sen: number | null }[];
    return rows.map((r) =>
      toPublicAssetDto({
        id: r.id,
        kind: r.kind,
        name: r.name,
        mime: r.mime,
        bytes: Number(r.bytes),
        thumb: r.thumb,
        createdAt: Number(r.created_at),
        venuePriceSen: r.venue_price_sen,
      }),
    );
  }
  return readLocalState((s) =>
    Object.values(s.assets[userId] ?? {})
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((a) => toPublicAssetDto(a)),
  );
}

export async function getAssetForUser(userId: string, assetId: string): Promise<{ asset: Asset; storageKey: string } | null> {
  if (!ASSET_ID_RE.test(assetId)) return null;
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`
      SELECT id, kind, name, mime, bytes, thumb, storage_key, created_at, venue_price_sen
      FROM pd_assets
      WHERE owner_user_id = ${userId} AND id = ${assetId}
    `) as {
      id: string;
      kind: AssetKind;
      name: string;
      mime: string;
      bytes: number;
      thumb: string | null;
      storage_key: string;
      created_at: string;
      venue_price_sen: number | null;
    }[];
    const r = rows[0];
    if (!r) return null;
    return {
      asset: toPublicAssetDto({
        id: r.id,
        kind: r.kind,
        name: r.name,
        mime: r.mime,
        bytes: Number(r.bytes),
        thumb: r.thumb,
        createdAt: Number(r.created_at),
        venuePriceSen: r.venue_price_sen,
      }),
      storageKey: r.storage_key,
    };
  }
  return readLocalState((s) => {
    const a = s.assets[userId]?.[assetId];
    return a ? { asset: toPublicAssetDto(a), storageKey: a.storageKey } : null;
  });
}

/**
 * Store a private photo or GLB asset strictly for `userId`.
 * Computes the SHA-256 content ID on the server and writes binary data ONLY to private storage (never public Blob).
 */
export async function saveAssetForUser(
  userId: string,
  input: { kind: AssetKind; name: string; mime: string; thumb: string | null; bytes: Uint8Array },
): Promise<{ asset: Asset; existed: boolean }> {
  const { kind, mime, bytes } = input;
  if (kind === "photo") {
    if (!PHOTO_TYPE_RE.test(mime)) throw new WorkspaceError("Photos must be PNG, JPG or WebP.", "bad_request", 400);
    if (bytes.length === 0 || bytes.length > PHOTO_MAX_BYTES) {
      throw new WorkspaceError("Photos must be 8 MB or smaller.", "too_large", 413);
    }
  } else if (kind === "model") {
    if (bytes.length === 0 || bytes.length > MODEL_MAX_BYTES) {
      throw new WorkspaceError("3D models must be 50 MB or smaller.", "too_large", 413);
    }
    if (!isGlb(bytes)) throw new WorkspaceError("That file is not a GLB 3D model.", "bad_request", 400);
  } else {
    throw new WorkspaceError("Unsupported asset type.", "bad_request", 400);
  }

  const hash = createHash("sha256").update(bytes).digest("hex");
  const id = assetIdFromHash(hash);
  const existing = await getAssetForUser(userId, id);
  if (existing) {
    return { asset: existing.asset, existed: true };
  }

  const name = cleanName(input.name) ?? "Untitled";
  const thumb = input.thumb && /^data:image\/(png|jpeg|webp);base64,/i.test(input.thumb) && input.thumb.length <= 200_000 ? input.thumb : null;
  const storageKey = privateAssetPath(userId, id);
  const now = Date.now();
  const normalizedMime = kind === "model" ? "model/gltf-binary" : mime;

  await savePrivateFile(userId, storageKey, bytes, normalizedMime);

  const asset: Asset = {
    id,
    kind,
    name,
    mime: normalizedMime,
    bytes: bytes.length,
    createdAt: now,
    thumb,
    builtIn: false,
  };

  return insertAssetMetadata(userId, asset, storageKey);
}

async function insertAssetMetadata(
  userId: string,
  asset: Asset,
  storageKey: string,
): Promise<{ asset: Asset; existed: boolean }> {
  if (hasDb()) {
    const sql = await db();
    const inserted = (await sql`
      INSERT INTO pd_assets (owner_user_id, id, kind, name, mime, bytes, thumb, storage_key, created_at, updated_at)
      VALUES (${userId}, ${asset.id}, ${asset.kind}, ${asset.name}, ${asset.mime}, ${asset.bytes}, ${asset.thumb}, ${storageKey}, ${asset.createdAt}, ${asset.createdAt})
      ON CONFLICT (owner_user_id, id) DO NOTHING
      RETURNING id
    `) as { id: string }[];
    if (inserted.length === 0) {
      const existing = await getAssetForUser(userId, asset.id);
      if (existing) return { asset: existing.asset, existed: true };
    }
    return { asset, existed: false };
  }
  return withLocalState((s) => {
    const existing = s.assets[userId]?.[asset.id];
    if (existing) return { asset: toPublicAssetDto(existing), existed: true };
    const stored: StoredAsset = { ...asset, ownerUserId: userId, storageKey, updatedAt: asset.createdAt };
    (s.assets[userId] ??= {})[asset.id] = stored;
    return { asset, existed: false };
  });
}

/** Check magic header bytes for PNG, JPEG, or WebP photos. */
function isSupportedImageBytes(head: Uint8Array, mime: string): boolean {
  if (mime === "image/png") {
    return head.length >= 8 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
  }
  if (mime === "image/jpeg" || mime === "image/jpg") {
    return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  }
  if (mime === "image/webp") {
    return (
      head.length >= 12 &&
      head[0] === 0x52 &&
      head[1] === 0x49 &&
      head[2] === 0x46 &&
      head[3] === 0x46 &&
      head[8] === 0x57 &&
      head[9] === 0x45 &&
      head[10] === 0x42 &&
      head[11] === 0x50
    );
  }
  return false;
}

/**
 * Verify a directly uploaded Private Blob object (size bound, content type, magic header, and SHA-256 hash)
 * by streaming it from private storage BEFORE inserting metadata into `pd_assets`.
 * Deletes any invalid or mismatched uploaded object immediately.
 */
export async function finalizePrivateBlobAssetForUser(
  userId: string,
  input: { assetId: string; kind: AssetKind; name: string; mime: string; thumb: string | null },
): Promise<{ asset: Asset; existed: boolean }> {
  if (!hasPrivateBlob()) {
    throw new WorkspaceError("Private Blob presigned finalization is unavailable on this server.", "bad_request", 400);
  }
  const { assetId, kind, mime } = input;
  if (!ASSET_ID_RE.test(assetId)) {
    throw new WorkspaceError("Invalid asset ID.", "bad_request", 400);
  }
  if (kind !== "photo" && kind !== "model") {
    throw new WorkspaceError("Unsupported asset type.", "bad_request", 400);
  }
  const normalizedMime = kind === "model" ? "model/gltf-binary" : mime;
  if (kind === "photo" && !PHOTO_TYPE_RE.test(normalizedMime)) {
    throw new WorkspaceError("Photos must be PNG, JPG or WebP.", "bad_request", 400);
  }
  if (kind === "model" && mime && mime !== "model/gltf-binary" && mime !== "application/octet-stream") {
    throw new WorkspaceError("3D models must be GLB (model/gltf-binary).", "bad_request", 400);
  }

  const existing = await getAssetForUser(userId, assetId);
  if (existing) return { asset: existing.asset, existed: true };

  const storageKey = privateAssetPath(userId, assetId);
  const opened = await openPrivateBlobStream(userId, storageKey);
  if (!opened) {
    throw new WorkspaceError("Uploaded file was not found in private storage.", "not_found", 404);
  }

  const maxBytes = kind === "model" ? MODEL_MAX_BYTES : PHOTO_MAX_BYTES;
  const rejectAndCleanup = async (msg: string, code: WorkspaceError["code"], status: number): Promise<never> => {
    await removePrivateFile(userId, storageKey).catch(() => {});
    throw new WorkspaceError(msg, code, status);
  };

  if (opened.size <= 0 || opened.size > maxBytes) {
    await opened.stream.cancel().catch(() => {});
    return rejectAndCleanup(
      kind === "model" ? "3D models must be 50 MB or smaller." : "Photos must be 8 MB or smaller.",
      "too_large",
      413,
    );
  }
  if (kind === "model" && opened.contentType && opened.contentType !== "model/gltf-binary" && opened.contentType !== "application/octet-stream") {
    await opened.stream.cancel().catch(() => {});
    return rejectAndCleanup("Uploaded file has an invalid content type for a GLB 3D model.", "bad_request", 400);
  }
  if (kind === "photo" && opened.contentType && !PHOTO_TYPE_RE.test(opened.contentType)) {
    await opened.stream.cancel().catch(() => {});
    return rejectAndCleanup("Uploaded file has an invalid content type for a photo.", "bad_request", 400);
  }

  const hash = createHash("sha256");
  const headerBuf = new Uint8Array(16);
  let headerLen = 0;
  let totalBytes = 0;

  const reader = opened.stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return rejectAndCleanup(
          kind === "model" ? "3D models must be 50 MB or smaller." : "Photos must be 8 MB or smaller.",
          "too_large",
          413,
        );
      }
      if (headerLen < headerBuf.length) {
        const take = Math.min(headerBuf.length - headerLen, value.byteLength);
        headerBuf.set(value.subarray(0, take), headerLen);
        headerLen += take;
      }
      hash.update(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) {
    return rejectAndCleanup("Uploaded file is empty.", "bad_request", 400);
  }

  const headSlice = headerBuf.subarray(0, headerLen);
  if (kind === "model" && !isGlb(headSlice)) {
    return rejectAndCleanup("Uploaded file is not a valid GLB 3D model.", "bad_request", 400);
  }
  if (kind === "photo" && !isSupportedImageBytes(headSlice, normalizedMime)) {
    return rejectAndCleanup("Uploaded file does not match the declared photo format.", "bad_request", 400);
  }

  const actualId = assetIdFromHash(hash.digest("hex"));
  if (actualId !== assetId) {
    return rejectAndCleanup("Uploaded file hash does not match the requested asset ID.", "bad_request", 400);
  }

  const name = cleanName(input.name) ?? "Untitled";
  const thumb =
    input.thumb && /^data:image\/(png|jpeg|webp);base64,/i.test(input.thumb) && input.thumb.length <= 200_000 ? input.thumb : null;
  const now = Date.now();
  const asset: Asset = {
    id: assetId,
    kind,
    name,
    mime: normalizedMime,
    bytes: totalBytes,
    createdAt: now,
    thumb,
    builtIn: false,
  };

  return insertAssetMetadata(userId, asset, storageKey);
}

/**
 * Resolve an owner's private asset for download:
 * - On Vercel with Private Blob: issues a short-lived narrowly scoped signed GET URL (works above 4.5 MB).
 * - Locally / Neon-only: reads private bytes directly for streaming.
 */
export async function resolveAssetDownloadForUser(
  userId: string,
  assetId: string,
): Promise<{ kind: "signed_url"; url: string; mime: string } | { kind: "bytes"; bytes: Uint8Array; mime: string } | null> {
  const found = await getAssetForUser(userId, assetId);
  if (!found) return null;
  if (hasPrivateBlob()) {
    const { presignedUrl } = await createPrivateSignedReadUrl(userId, found.storageKey);
    return { kind: "signed_url", url: presignedUrl, mime: found.asset.mime };
  }
  const bytes = await readPrivateFile(userId, found.storageKey);
  if (!bytes) return null;
  return { kind: "bytes", bytes, mime: found.asset.mime };
}

export async function renameAssetForUser(userId: string, assetId: string, nextName: string): Promise<Asset> {
  if (!ASSET_ID_RE.test(assetId)) throw new WorkspaceError("Asset not found.", "not_found", 404);
  const clean = cleanName(nextName);
  if (!clean) throw new WorkspaceError("Asset name must be 1 to 60 characters.", "bad_request", 400);
  const now = Date.now();

  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`
      UPDATE pd_assets
      SET name = ${clean}, updated_at = ${now}
      WHERE owner_user_id = ${userId} AND id = ${assetId}
      RETURNING id, kind, name, mime, bytes, thumb, created_at, venue_price_sen
    `) as { id: string; kind: AssetKind; name: string; mime: string; bytes: number; thumb: string | null; created_at: string; venue_price_sen: number | null }[];
    if (!rows[0]) throw new WorkspaceError("Asset not found.", "not_found", 404);
    return toPublicAssetDto({
      id: rows[0].id,
      kind: rows[0].kind,
      name: rows[0].name,
      mime: rows[0].mime,
      bytes: Number(rows[0].bytes),
      thumb: rows[0].thumb,
      createdAt: Number(rows[0].created_at),
      venuePriceSen: rows[0].venue_price_sen,
    });
  }

  return withLocalState((s) => {
    const a = s.assets[userId]?.[assetId];
    if (!a) throw new WorkspaceError("Asset not found.", "not_found", 404);
    a.name = clean;
    a.updatedAt = now;
    return toPublicAssetDto(a);
  });
}

export async function deleteAssetForUser(userId: string, assetId: string): Promise<void> {
  const found = await getAssetForUser(userId, assetId);
  if (!found) throw new WorkspaceError("Asset not found.", "not_found", 404);

  if (found.asset.kind === "model") {
    const ws = await getWorkspaceForUser(userId);
    const ref = modelRefOf(found.asset);
    if (ws.items.some((i) => i.modelUrl === ref)) {
      throw new WorkspaceError("This 3D model is still used by one of your items. Pick another model first.", "in_use", 409);
    }
  }

  if (hasDb()) {
    const sql = await db();
    await sql`DELETE FROM pd_assets WHERE owner_user_id = ${userId} AND id = ${assetId}`;
  } else {
    await withLocalState((s) => {
      if (s.assets[userId]) delete s.assets[userId][assetId];
    });
  }
  await removePrivateFile(userId, found.storageKey).catch(() => {});
}

/** Read private binary bytes for an asset ONLY if owned by `userId`. */
export async function readAssetBytesForUser(userId: string, assetId: string): Promise<{ bytes: Uint8Array; mime: string; name: string } | null> {
  const found = await getAssetForUser(userId, assetId);
  if (!found) return null;
  const bytes = await readPrivateFile(userId, found.storageKey);
  if (!bytes) return null;
  return { bytes, mime: found.asset.mime, name: found.asset.name };
}

/**
 * Promote explicitly published 3D models from the authenticated owner's private asset store into
 * guest share storage for `slug`. Private assets not referenced by the published share are never copied.
 */
export async function promotePrivateModelsToShare(slug: string, userId: string, missingIds: string[]): Promise<string[]> {
  const stillMissing: string[] = [];
  for (const id of missingIds) {
    const owned = await readAssetBytesForUser(userId, id);
    if (!owned) {
      stillMissing.push(id);
      continue;
    }
    const res = await putModel(slug, id, owned.bytes);
    if (res !== "ok") stillMissing.push(id);
  }
  return stillMissing;
}

/* ───────── explicit authenticated import of legacy browser data ───────── */

export interface LegacyImportResult {
  importedEvents: number;
  importedItems: number;
  claimedSlugs: string[];
  skippedSlugs: { slug: string; reason: string }[];
}

/**
 * Safely import existing browser localStorage data (`setpiece:v1`) into an authenticated user's Neon workspace.
 *
 * - Never hands an existing published proposal to a different account.
 * - Legacy unmigrated proposals (`owner_user_id IS NULL`) are claimed ONLY when `legacyShareToken` proves
 *   ownership of the legacy share hash; otherwise the event is imported as an unpublished draft with its slug cleared.
 */
export async function importLegacyWorkspaceForUser(
  userId: string,
  payload: { rawDb: unknown; legacyShareToken?: string | null },
): Promise<LegacyImportResult> {
  const parsed = normalizeDB(payload.rawDb);
  const existing = await getWorkspaceForUser(userId);
  const existingItemIds = new Set(existing.items.map((i) => i.id));
  const existingEventIds = new Set(existing.events.map((e) => e.id));

  let importedItems = 0;
  for (const it of parsed.items) {
    if (!RECORD_ID_RE.test(it.id)) continue;
    if (!existingItemIds.has(it.id)) {
      await upsertItemForUser(userId, it);
      importedItems++;
    }
  }

  let importedEvents = 0;
  const claimedSlugs: string[] = [];
  const skippedSlugs: { slug: string; reason: string }[] = [];

  for (const ev of parsed.events) {
    if (!RECORD_ID_RE.test(ev.id)) continue;
    let nextEv: WeddingEvent = structuredClone(ev);

    if (nextEv.share.published && nextEv.share.slug && SLUG_RE.test(nextEv.share.slug)) {
      const slug = nextEv.share.slug;
      const shareOwner = await getShareOwner(slug);
      if (shareOwner) {
        if (shareOwner.ownerUserId === userId) {
          // Already owned by this authenticated user
        } else if (shareOwner.ownerUserId === null) {
          const claim = await claimLegacyShare(slug, userId, payload.legacyShareToken);
          if (claim.status === "claimed" || claim.status === "already_owner") {
            claimedSlugs.push(slug);
          } else {
            nextEv = { ...nextEv, share: { ...nextEv.share, slug: "", published: false, publishedAt: null } };
            skippedSlugs.push({ slug, reason: "Legacy browser token did not match the published proposal owner." });
          }
        } else {
          nextEv = { ...nextEv, share: { ...nextEv.share, slug: "", published: false, publishedAt: null } };
          skippedSlugs.push({ slug, reason: "This proposal link already belongs to another account." });
        }
      } else {
        // Not currently published on server: import safely as draft ready for explicit publishing
        nextEv = { ...nextEv, share: { ...nextEv.share, published: false, publishedAt: null } };
      }
    }

    if (!existingEventIds.has(nextEv.id)) {
      await upsertEventForUser(userId, nextEv);
      importedEvents++;
    } else {
      // Update unmodified starter copy if legacy copy was edited more recently, without stealing another user's slug
      const current = existing.events.find((e) => e.id === nextEv.id);
      if (current && nextEv.updatedAt > current.updatedAt) {
        await upsertEventForUser(userId, nextEv);
        importedEvents++;
      }
    }
  }

  return { importedEvents, importedItems, claimedSlugs, skippedSlugs };
}
