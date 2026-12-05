"use client";

/**
 * Local demo store (browser localStorage). SIMULATED until a backend is connected — keep these
 * function names when swapping it out:
 *   useDB / getEvent / saveEvent / createEvent / duplicateEvent / deleteEvent
 *   getItem / saveItem / createItem / deleteItem
 *   findBySlug / addFeedback / mergeFeedback
 * A published proposal is also copied to the app server (see lib/share-client.ts) so a phone can open it.
 */
import { useSyncExternalStore } from "react";
import { DB_VERSION, baseEvent, defaultThemes, newId, normalizeDB, seedDB, type DB } from "./seed";
import type { Feedback, Item, WeddingEvent } from "./types";

const KEY = "setpiece:v1"; // kept so data saved before the upgrade is migrated, not lost

let cache: DB | null = null;
const listeners = new Set<() => void>();

function read(): DB {
  if (cache) return cache;
  if (typeof window === "undefined") return serverSnapshot;
  try {
    const raw = window.localStorage.getItem(KEY);
    cache = raw ? normalizeDB(JSON.parse(raw)) : seedDB();
  } catch {
    cache = seedDB();
  }
  return cache!;
}

function write(next: DB) {
  cache = { ...next, version: DB_VERSION };
  try {
    window.localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    /* storage full (large images) — keep in memory */
  }
  listeners.forEach((l) => l());
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === KEY) {
      cache = null;
      listeners.forEach((l) => l());
    }
  });
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

const serverSnapshot: DB = seedDB();

export function useDB(): DB {
  return useSyncExternalStore(subscribe, read, () => serverSnapshot);
}

export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}

/* ───────── events ───────── */

export const getEvent = (db: DB, id: string) => db.events.find((e) => e.id === id) ?? null;

export function saveEvent(e: WeddingEvent) {
  const db = read();
  write({ ...db, events: db.events.map((x) => (x.id === e.id ? { ...e, updatedAt: Date.now() } : x)) });
}

export function patchEvent(id: string, patch: Partial<WeddingEvent>) {
  const event = getEvent(read(), id);
  if (event) saveEvent({ ...event, ...patch });
}

export function createEvent(initial?: Pick<WeddingEvent, "space" | "venueName">): WeddingEvent {
  const db = read();
  const now = Date.now();
  const e = baseEvent({ id: newId("e"), style: "malay", createdAt: now, updatedAt: now, ...initial });
  write({ ...db, events: [e, ...db.events] });
  return e;
}

/** Copy an event as a starting point for the next client: same space, items and colours; no link or responses. */
export function duplicateEvent(id: string): WeddingEvent | null {
  const db = read();
  const src = getEvent(db, id);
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
  write({ ...db, events: [copy, ...db.events] });
  return copy;
}

/** A new event made elsewhere (from a template), with the items it places that this browser does not have yet. */
export function addEvent(make: (base: WeddingEvent, items: Item[]) => { event: WeddingEvent; missingItems: Item[] }): WeddingEvent {
  const db = read();
  const now = Date.now();
  const { event, missingItems } = make(baseEvent({ id: newId("e"), style: "malay", createdAt: now, updatedAt: now }), db.items);
  const have = new Set(db.items.map((i) => i.id));
  write({ ...db, events: [event, ...db.events], items: [...missingItems.filter((i) => !have.has(i.id)), ...db.items] });
  return event;
}

export function deleteEvent(id: string) {
  const db = read();
  write({ ...db, events: db.events.filter((e) => e.id !== id) });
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
  read().events.some((e) => e.id !== exceptId && e.share.published && e.share.slug === slug);

export const findBySlug = (db: DB, slug: string) => db.events.find((e) => e.share.published && e.share.slug === slug) ?? null;

export function addFeedback(eventId: string, f: Omit<Feedback, "at">) {
  const db = read();
  write({ ...db, events: db.events.map((e) => (e.id === eventId ? { ...e, feedback: [...e.feedback, { ...f, at: Date.now() }] } : e)) });
}

const fbKey = (f: Feedback) => `${f.at}|${f.name}|${f.decision}`;

/** Add responses that arrived on the app server (from the client's phone). Returns true if anything was new. */
export function mergeFeedback(eventId: string, incoming: Feedback[]): boolean {
  const db = read();
  const ev = getEvent(db, eventId);
  if (!ev) return false;
  const have = new Set(ev.feedback.map(fbKey));
  const fresh = incoming.filter((f) => !have.has(fbKey(f)));
  if (!fresh.length) return false;
  const feedback = [...ev.feedback, ...fresh].sort((a, b) => a.at - b.at);
  write({ ...db, events: db.events.map((e) => (e.id === eventId ? { ...e, feedback } : e)) });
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
  const db = read();
  write({ ...db, items: db.items.map((x) => (x.id === it.id ? it : x)) });
}

export function createItem(fields: Omit<Item, "id" | "createdAt" | "reviewedAt" | "status">): Item {
  const db = read();
  const it: Item = { ...fields, id: newId("it"), status: "approved", createdAt: Date.now(), reviewedAt: null };
  write({ ...db, items: [it, ...db.items] });
  return it;
}

export function deleteItem(id: string) {
  const db = read();
  write({ ...db, items: db.items.filter((i) => i.id !== id), events: db.events.map((e) => ({ ...e, placements: e.placements.filter((p) => p.itemId !== id) })) });
}

export function resetDemo() {
  write(seedDB());
}

export { defaultThemes };
export type { DB };
