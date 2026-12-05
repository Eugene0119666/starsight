import type { Feedback, Item, WeddingEvent } from "./types";

/**
 * Shared proposals held in the memory of the running app server, so a phone on the same Wi-Fi
 * can open the client link and its response reaches the planner.
 * Limits: cleared when the server restarts, and not shared between serverless instances after
 * deployment. Swap for Supabase (on hold) before relying on it in production.
 */

export interface ShareSnapshot {
  event: WeddingEvent;
  items: Item[];
  feedback: Feedback[];
  updatedAt: number;
}

const g = globalThis as typeof globalThis & { __protodropShares?: Map<string, ShareSnapshot>; __protodropOwners?: Map<string, string> };
const shares: Map<string, ShareSnapshot> = (g.__protodropShares ??= new Map());
/** slug → the planner browser's token. Only that browser can update or remove the page. Never sent to clients. */
const owners: Map<string, string> = (g.__protodropOwners ??= new Map());

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
export const TOKEN_RE = /^[A-Za-z0-9-]{16,128}$/;
export const MAX_BODY_BYTES = 4_000_000;
export const MAX_SHARES = 500;
export const MAX_FEEDBACK = 200;

/** True when this token may write the slug: nobody owns it yet, or the same browser does. */
export function canWrite(slug: string, token: string | null): boolean {
  if (!token || !TOKEN_RE.test(token)) return false;
  const owner = owners.get(slug);
  return owner === undefined || owner === token;
}

export function getShare(slug: string): ShareSnapshot | null {
  return shares.get(slug) ?? null;
}

export function putShare(slug: string, event: WeddingEvent, items: Item[], token: string): ShareSnapshot {
  const prev = shares.get(slug);
  if (!prev && shares.size >= MAX_SHARES) {
    // drop the page that has gone longest without a change
    const oldest = [...shares.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt)[0]?.[0];
    if (oldest) deleteShare(oldest);
  }
  // Responses that arrived on the server stay, even if the planner's copy has not picked them up yet.
  const seen = new Set<string>();
  const feedback = [...(prev?.feedback ?? []), ...(event.feedback ?? [])]
    .filter((f) => {
      const k = `${f.at}|${f.name}|${f.decision}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => a.at - b.at)
    .slice(-MAX_FEEDBACK);
  const used = new Set(event.placements.map((p) => p.itemId));
  const snap: ShareSnapshot = {
    event: { ...event, referenceImage: null, feedback },
    items: items.filter((i) => used.has(i.id)),
    feedback,
    updatedAt: Date.now(),
  };
  shares.set(slug, snap);
  owners.set(slug, token);
  return snap;
}

export function deleteShare(slug: string): boolean {
  owners.delete(slug);
  return shares.delete(slug);
}

export function addShareFeedback(slug: string, f: Omit<Feedback, "at">): ShareSnapshot | null {
  const snap = shares.get(slug);
  if (!snap) return null;
  const entry: Feedback = { ...f, at: Date.now() };
  snap.feedback = [...snap.feedback, entry].slice(-MAX_FEEDBACK);
  snap.event = { ...snap.event, feedback: snap.feedback };
  snap.updatedAt = entry.at;
  return snap;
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
