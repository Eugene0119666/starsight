import { ASSET_ID_RE, MODEL_MAX_BYTES, PHOTO_TYPE_RE, cleanName, type Asset, type AssetKind } from "./assets";
import type { Item, Placement, WeddingEvent } from "./types";

/**
 * The studio library: the asset library and the event templates, saved on the app server (Neon for the lists,
 * Vercel Blob for the files) so they follow the planner to any laptop. Rules only, shared by the browser, the API
 * routes and the tests; the server store is lib/server/library-store.ts, the browser side lib/library-client.ts.
 */

/** An asset as the server keeps it: the browser's record, plus where its file can be downloaded. */
export interface LibraryAsset extends Omit<Asset, "builtIn"> {
  /** The file's public Blob URL, or null when the server keeps it itself (laptop demo: ask the file route). */
  url: string | null;
}

/** An event to start the next one from: the space, layout, colours and budget lines, with the items it places. */
export interface Template {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  event: TemplateEvent;
  /** The items the layout places, copied so another laptop that lacks them can add them. */
  items: Item[];
}

/** The parts of an event a template keeps. The client's own details (customer name, date, budget, notes, link) are left out. */
export type TemplateEvent = Pick<
  WeddingEvent,
  "venueType" | "venueName" | "guests" | "style" | "palette" | "concept" | "layout" | "lines" | "space" | "placements" | "deliverySen" | "themes"
>;

export const TEMPLATE_ID_RE = /^t-[a-z0-9]{6,24}$/;
/** Under Vercel's 4.5 MB request limit, with room for the JSON around it. */
export const TEMPLATE_MAX_BYTES = 3_500_000;
export const MAX_TEMPLATES = 200;
export const THUMB_MAX_CHARS = 300_000;
export const PHOTO_SAVED_MAX_BYTES = 8 * 1024 * 1024;
/**
 * The whole library per owner. Vercel Blob's free plan holds 1 GB for everything (client links and Hi3D models too),
 * and going over locks the store for 30 days, so the library stops well short. LIBRARY_MAX_MB changes it.
 */
export const LIBRARY_MAX_BYTES_DEFAULT = 500 * 1024 * 1024;

export const libraryMaxBytes = (env: string | undefined) => {
  const mb = Number(env);
  return Number.isFinite(mb) && mb > 0 ? Math.round(mb * 1024 * 1024) : LIBRARY_MAX_BYTES_DEFAULT;
};

/** Where an asset's file sits in Blob, under a folder only the server can name (see lib/server/library-store). */
export const libraryFilePath = (folder: string, id: string, kind: AssetKind, mime: string) =>
  `library/${folder}/${id}.${kind === "model" ? "glb" : mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg"}`;

/** What the template list shows, without the whole layout. */
export interface TemplateSummary {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  venueType: string;
  venueName: string;
  space: { kind: string; widthCm: number; depthCm: number; heightCm: number };
  placements: number;
  items: number;
}

export const summaryOf = (t: Template): TemplateSummary => ({
  id: t.id,
  name: t.name,
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
  venueType: t.event.venueType,
  venueName: t.event.venueName,
  space: { kind: t.event.space.kind, widthCm: t.event.space.widthCm, depthCm: t.event.space.depthCm, heightCm: t.event.space.heightCm },
  placements: t.event.placements.length,
  items: t.items.length,
});

/* ───────── checking what the browser sends ───────── */

export type AssetMeta = Omit<LibraryAsset, "url">;

/** An asset record from the browser, checked, or the reason it is refused. */
export function readAssetMeta(x: unknown, id: string): AssetMeta | { error: string } {
  if (!x || typeof x !== "object") return { error: "bad_json" };
  const a = x as Partial<Asset>;
  if (!ASSET_ID_RE.test(id) || a.id !== id) return { error: "bad_id" };
  if (a.kind !== "photo" && a.kind !== "model") return { error: "bad_kind" };
  const name = typeof a.name === "string" ? cleanName(a.name) : null;
  if (!name) return { error: "bad_name" };
  const mime = a.kind === "model" ? "model/gltf-binary" : typeof a.mime === "string" && PHOTO_TYPE_RE.test(a.mime) ? a.mime : null;
  if (!mime) return { error: "bad_type" };
  const max = a.kind === "model" ? MODEL_MAX_BYTES : PHOTO_SAVED_MAX_BYTES;
  if (typeof a.bytes !== "number" || !Number.isInteger(a.bytes) || a.bytes <= 0 || a.bytes > max) return { error: "too_large" };
  const thumb = typeof a.thumb === "string" && a.thumb.startsWith("data:image/") && a.thumb.length <= THUMB_MAX_CHARS ? a.thumb : null;
  const createdAt = typeof a.createdAt === "number" && Number.isFinite(a.createdAt) ? Math.round(a.createdAt) : Date.now();
  return { id, kind: a.kind, name, mime, bytes: a.bytes, thumb, createdAt };
}

/** A template from the browser, checked. `now` stamps it. */
export function readTemplate(x: unknown, id: string, now: number): Template | { error: string } {
  if (!x || typeof x !== "object") return { error: "bad_json" };
  const t = x as Partial<Template>;
  if (!TEMPLATE_ID_RE.test(id)) return { error: "bad_id" };
  const name = typeof t.name === "string" ? cleanName(t.name) : null;
  if (!name) return { error: "bad_name" };
  const e = t.event as Partial<TemplateEvent> | undefined;
  if (!e || typeof e !== "object" || !e.space || typeof e.space.widthCm !== "number" || !Array.isArray(e.placements) || !Array.isArray(e.lines) || !Array.isArray(e.palette)) return { error: "bad_event" };
  if (!Array.isArray(t.items) || t.items.some((i) => !i || typeof i !== "object" || typeof (i as Item).id !== "string")) return { error: "bad_items" };
  const createdAt = typeof t.createdAt === "number" && Number.isFinite(t.createdAt) ? Math.round(t.createdAt) : now;
  return { id, name, createdAt, updatedAt: now, event: pickEvent(e as TemplateEvent), items: t.items as Item[] };
}

/* ───────── templates ───────── */

const pickEvent = (e: TemplateEvent): TemplateEvent => ({
  venueType: e.venueType,
  venueName: e.venueName,
  guests: e.guests,
  style: e.style,
  palette: e.palette,
  concept: e.concept ?? null,
  layout: e.layout,
  lines: e.lines,
  space: e.space,
  placements: e.placements,
  deliverySen: e.deliverySen,
  themes: e.themes,
});

/** A template from an event: its space, layout, colours and budget lines, and the items it places. */
export function makeTemplate(event: WeddingEvent, items: Item[], id: string, name: string, now: number): Template {
  const used = new Set(event.placements.map((p) => p.itemId));
  return {
    id,
    name: cleanName(name) ?? "Template",
    createdAt: now,
    updatedAt: now,
    event: structuredClone(pickEvent(event)),
    items: structuredClone(items.filter((i) => used.has(i.id))),
  };
}

/**
 * A new event from a template, in place of `base` (a fresh blank event): the template's parts on top, new ids for
 * its placements, and the client's details left empty. Also says which of the template's items this browser lacks,
 * to add them first.
 */
export function eventFromTemplate(t: Template, base: WeddingEvent, localItems: Pick<Item, "id">[], newId: (prefix: string) => string): { event: WeddingEvent; missingItems: Item[] } {
  const have = new Set(localItems.map((i) => i.id));
  const known = new Set([...have, ...t.items.map((i) => i.id)]);
  const placements: Placement[] = t.event.placements.filter((p) => known.has(p.itemId)).map((p) => ({ ...p, id: newId("pl") }));
  const event: WeddingEvent = {
    ...base,
    ...structuredClone(pickEvent(t.event)),
    placements,
    share: { slug: "", published: false, showBudget: base.share.showBudget, publishedAt: null },
    feedback: [],
  };
  return { event, missingItems: structuredClone(t.items.filter((i) => !have.has(i.id))) };
}

/** Bytes a template takes as JSON, to refuse one too large before sending it. */
export const templateBytes = (t: Template) => new TextEncoder().encode(JSON.stringify(t)).length;

/** Assets to merge into the browser: which to fetch the record of, and which saved ones were deleted on another laptop. */
export function planSync(local: { id: string; synced?: boolean }[], remote: { id: string }[]): { add: string[]; upload: string[]; removed: string[] } {
  const there = new Set(remote.map((r) => r.id));
  const here = new Set(local.map((l) => l.id));
  return {
    add: remote.filter((r) => !here.has(r.id)).map((r) => r.id),
    upload: local.filter((l) => !there.has(l.id) && !l.synced).map((l) => l.id),
    removed: local.filter((l) => !there.has(l.id) && l.synced).map((l) => l.id),
  };
}
