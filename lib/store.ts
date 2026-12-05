"use client";

/**
 * Owner-scoped workspace store backed by the server (`/api/workspace`, `/api/events/[id]`, `/api/items/[id]`),
 * persisted in Neon Postgres so a signed-in planner can resume drafts across devices.
 *
 * Legacy browser data (`localStorage["setpiece:v1"]`) is NEVER silently merged or handed to another account;
 * callers can explicitly inspect and import it via `detectLegacyWorkspace()` and `importLegacyWorkspace()`.
 */
import { useSyncExternalStore } from "react";
import { DB_VERSION, baseEvent, defaultThemes, newId, normalizeDB, seedDB, type DB } from "./seed";
import type { Feedback, Item, WeddingEvent } from "./types";

const LEGACY_KEY = "setpiece:v1";
const LEGACY_TOKEN_KEY = "protodrop:share-token";
const LEGACY_DISMISSED_PREFIX = "protodrop:legacy-import-done:";

const EMPTY_DB: DB = { version: DB_VERSION, events: [], items: [] };

let activeUserId: string | null = null;
let cache: DB = EMPTY_DB;
let hydrated = false;
let loadingPromise: Promise<void> | null = null;
const listeners = new Set<() => void>();
const eventTimers = new Map<string, ReturnType<typeof setTimeout>>();

function emit() {
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function setCache(next: DB) {
  cache = { ...next, version: DB_VERSION };
  emit();
}

/** Bind the client store to a signed-in user and load their owner-scoped workspace from the server. */
export function loadWorkspaceForUser(userId: string, force = false): Promise<void> {
  if (activeUserId !== userId) {
    for (const t of eventTimers.values()) clearTimeout(t);
    eventTimers.clear();
    activeUserId = userId;
    cache = EMPTY_DB;
    hydrated = false;
    loadingPromise = null;
    emit();
  }
  if (loadingPromise && !force) return loadingPromise;
  const targetUser = userId;
  loadingPromise = (async () => {
    try {
      const r = await fetch("/api/workspace", { cache: "no-store" });
      if (activeUserId !== targetUser) return;
      if (r.status === 401 || r.status === 403) {
        const b = (await r.json().catch(() => null)) as { error?: string } | null;
        clearWorkspaceClientState();
        if (typeof window !== "undefined") {
          window.location.href = b?.error === "suspended" ? "/login?error=suspended" : "/login";
        }
        return;
      }
      if (r.ok) {
        const data = (await r.json()) as DB;
        cache = {
          version: DB_VERSION,
          events: Array.isArray(data.events) ? data.events : [],
          items: Array.isArray(data.items) ? data.items : [],
        };
      }
    } finally {
      if (activeUserId === targetUser) {
        hydrated = true;
        emit();
      }
    }
  })();
  return loadingPromise;
}

/** Clear in-memory client cache on sign-out so another user signing in on this browser starts clean. */
export function clearWorkspaceClientState() {
  for (const t of eventTimers.values()) clearTimeout(t);
  eventTimers.clear();
  activeUserId = null;
  cache = EMPTY_DB;
  hydrated = false;
  loadingPromise = null;
  emit();
}

async function persistEvent(ev: WeddingEvent) {
  try {
    await fetch(`/api/events/${encodeURIComponent(ev.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: ev }),
    });
  } catch {
    /* keep optimistic state; next edit or reload syncs */
  }
}

function scheduleEventPersist(ev: WeddingEvent, immediate = false) {
  const prev = eventTimers.get(ev.id);
  if (prev) clearTimeout(prev);
  if (immediate) {
    eventTimers.delete(ev.id);
    void persistEvent(ev);
    return;
  }
  const timer = setTimeout(() => {
    eventTimers.delete(ev.id);
    void persistEvent(ev);
  }, 350);
  eventTimers.set(ev.id, timer);
}

async function persistItem(it: Item) {
  try {
    await fetch(`/api/items/${encodeURIComponent(it.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ item: it }),
    });
  } catch {
    /* keep optimistic state */
  }
}

export function useDB(): DB {
  return useSyncExternalStore(subscribe, () => cache, () => EMPTY_DB);
}

export function useHydrated(): boolean {
  return useSyncExternalStore(subscribe, () => hydrated, () => false);
}

/* ───────── events ───────── */

export const getEvent = (db: DB, id: string) => db.events.find((e) => e.id === id) ?? null;

export function saveEvent(e: WeddingEvent) {
  const nextEv: WeddingEvent = { ...e, updatedAt: Date.now() };
  const prevEv = cache.events.find((x) => x.id === e.id);
  const exists = !!prevEv;
  const shareChanged = prevEv?.share.published !== nextEv.share.published || prevEv?.share.slug !== nextEv.share.slug;
  setCache({
    ...cache,
    events: exists ? cache.events.map((x) => (x.id === e.id ? nextEv : x)) : [nextEv, ...cache.events],
  });
  scheduleEventPersist(nextEv, shareChanged || !exists);
}

export function patchEvent(id: string, patch: Partial<WeddingEvent>) {
  const event = getEvent(cache, id);
  if (event) saveEvent({ ...event, ...patch });
}

export function createEvent(initial?: Pick<WeddingEvent, "space" | "venueName">): WeddingEvent {
  const now = Date.now();
  const e = baseEvent({ id: newId("e"), style: "malay", createdAt: now, updatedAt: now, ...initial });
  setCache({ ...cache, events: [e, ...cache.events] });
  scheduleEventPersist(e, true);
  return e;
}

/** Copy an event as a starting point for the next client: same space, items and colours; no link or responses. */
export function duplicateEvent(id: string): WeddingEvent | null {
  const src = getEvent(cache, id);
  if (!src) return null;
  const now = Date.now();
  const copy: WeddingEvent = {
    ...structuredClone(src),
    id: newId("e"),
    couple: src.couple ? `${src.couple} (copy)` : "",
    placements: src.placements.map((p) => ({ ...p, id: newId("pl") })),
    share: { slug: "", published: false, showBudget: src.share.showBudget, publishedAt: null },
    feedback: [],
    createdAt: now,
    updatedAt: now,
  };
  setCache({ ...cache, events: [copy, ...cache.events] });
  scheduleEventPersist(copy, true);
  return copy;
}

/** A new event made from a saved template, with any missing items persisted to the signed-in user's workspace. */
export function addEvent(make: (base: WeddingEvent, items: Item[]) => { event: WeddingEvent; missingItems: Item[] }): WeddingEvent {
  const now = Date.now();
  const { event, missingItems } = make(baseEvent({ id: newId("e"), style: "malay", createdAt: now, updatedAt: now }), cache.items);
  const have = new Set(cache.items.map((i) => i.id));
  const addedItems = missingItems.filter((i) => !have.has(i.id));
  setCache({ ...cache, events: [event, ...cache.events], items: [...addedItems, ...cache.items] });
  for (const it of addedItems) void persistItem(it);
  scheduleEventPersist(event, true);
  return event;
}

export function deleteEvent(id: string) {
  const t = eventTimers.get(id);
  if (t) clearTimeout(t);
  eventTimers.delete(id);
  setCache({ ...cache, events: cache.events.filter((e) => e.id !== id) });
  void fetch(`/api/events/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
}

export function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/&/g, " ")
      .normalize("NFKD")
      .replace(/[^\w\s-]/g, "")
      .trim()
      .replace(/[\s_]+/g, "-")
      .replace(/-+/g, "-")
      .slice(0, 48) || "wedding"
  );
}

export const slugTaken = (slug: string, exceptId: string) =>
  cache.events.some((e) => e.id !== exceptId && e.share.published && e.share.slug === slug);

export const findBySlug = (db: DB, slug: string) => db.events.find((e) => e.share.published && e.share.slug === slug) ?? null;

export function addFeedback(eventId: string, f: Omit<Feedback, "at">) {
  const ev = getEvent(cache, eventId);
  if (!ev) return;
  const nextEv: WeddingEvent = { ...ev, feedback: [...ev.feedback, { ...f, at: Date.now() }] };
  setCache({ ...cache, events: cache.events.map((e) => (e.id === eventId ? nextEv : e)) });
  scheduleEventPersist(nextEv, true);
}

const fbKey = (f: Feedback) => `${f.at}|${f.name}|${f.decision}`;

/** Add responses that arrived on the app server (from the client's phone). Returns true if anything was new. */
export function mergeFeedback(eventId: string, incoming: Feedback[]): boolean {
  const ev = getEvent(cache, eventId);
  if (!ev) return false;
  const have = new Set(ev.feedback.map(fbKey));
  const fresh = incoming.filter((f) => !have.has(fbKey(f)));
  if (!fresh.length) return false;
  const feedback = [...ev.feedback, ...fresh].sort((a, b) => a.at - b.at);
  const nextEv: WeddingEvent = { ...ev, feedback };
  setCache({ ...cache, events: cache.events.map((e) => (e.id === eventId ? nextEv : e)) });
  scheduleEventPersist(nextEv);
  return true;
}

export function eventStatus(e: WeddingEvent): string {
  const last = e.feedback.at(-1);
  if (last) return last.decision === "approve" ? "Client approved" : "Changes requested";
  if (e.share.published) return "Sent to client";
  if (e.step >= 5) return "Quoting";
  if (e.step >= 3) return "Layout";
  return "Venue";
}

/* ───────── items ───────── */

export const getItem = (db: DB, id: string) => db.items.find((i) => i.id === id) ?? null;

export function saveItem(it: Item) {
  const exists = cache.items.some((x) => x.id === it.id);
  setCache({ ...cache, items: exists ? cache.items.map((x) => (x.id === it.id ? it : x)) : [it, ...cache.items] });
  void persistItem(it);
}

export function createItem(fields: Omit<Item, "id" | "createdAt" | "reviewedAt" | "status">): Item {
  const it: Item = { ...fields, id: newId("it"), status: "approved", createdAt: Date.now(), reviewedAt: null };
  setCache({ ...cache, items: [it, ...cache.items] });
  void persistItem(it);
  return it;
}

export function deleteItem(id: string) {
  setCache({
    ...cache,
    items: cache.items.filter((i) => i.id !== id),
    events: cache.events.map((e) => ({ ...e, placements: e.placements.filter((p) => p.itemId !== id) })),
  });
  void fetch(`/api/items/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
}

export function resetDemo() {
  const seeded = seedDB();
  setCache({
    ...seeded,
    events: seeded.events.map((e) => ({ ...e, share: { ...e.share, published: false, publishedAt: null } })),
  });
}

/* ───────── explicit legacy browser data detection & safe import ───────── */

export interface LegacyLocalSummary {
  eventsCount: number;
  itemsCount: number;
  hasShareToken: boolean;
}

export function detectLegacyWorkspace(userId: string): LegacyLocalSummary | null {
  if (typeof window === "undefined") return null;
  if (window.localStorage.getItem(`${LEGACY_DISMISSED_PREFIX}${userId}`)) return null;
  const raw = window.localStorage.getItem(LEGACY_KEY);
  if (!raw) return null;
  try {
    const parsed = normalizeDB(JSON.parse(raw));
    if (parsed.events.length === 0 && parsed.items.length === 0) return null;
    return {
      eventsCount: parsed.events.length,
      itemsCount: parsed.items.length,
      hasShareToken: !!window.localStorage.getItem(LEGACY_TOKEN_KEY),
    };
  } catch {
    return null;
  }
}

export function dismissLegacyWorkspaceImport(userId: string) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(`${LEGACY_DISMISSED_PREFIX}${userId}`, String(Date.now()));
}

export async function importLegacyWorkspace(userId: string): Promise<{
  importedEvents: number;
  importedItems: number;
  importedAssets: number;
  claimedSlugs: string[];
  skippedSlugs: { slug: string; reason: string }[];
}> {
  const rawStr = typeof window !== "undefined" ? window.localStorage.getItem(LEGACY_KEY) : null;
  const legacyShareToken = typeof window !== "undefined" ? window.localStorage.getItem(LEGACY_TOKEN_KEY) : null;
  const rawDb = rawStr ? JSON.parse(rawStr) : { events: [], items: [] };

  // 1. Import legacy IndexedDB assets into this user's private server asset store
  const { importLegacyIndexedDbAssets } = await import("./asset-store");
  const importedAssets = await importLegacyIndexedDbAssets();

  // 2. Import events, items, and verify any legacy share token proof on the server
  const r = await fetch("/api/workspace/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ db: rawDb, legacyShareToken }),
  });
  if (!r.ok) {
    const b = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new Error(b?.message ?? "Could not import local browser data.");
  }
  const res = (await r.json()) as {
    importedEvents: number;
    importedItems: number;
    claimedSlugs: string[];
    skippedSlugs: { slug: string; reason: string }[];
  };
  dismissLegacyWorkspaceImport(userId);
  await loadWorkspaceForUser(userId, true);
  return { ...res, importedAssets };
}

export { defaultThemes };
export type { DB };
