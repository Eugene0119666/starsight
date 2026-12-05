"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { mergeFeedback } from "./store";
import type { ShareSnapshot } from "./share-server";
import type { Feedback, Item, WeddingEvent } from "./types";

/** Talks to app/api/share. Used by the planner (publish, keep in sync, pull responses) and the client page. */

/** taken = another browser published this link first; the planner must pick another link. */
export type SyncState = "off" | "syncing" | "live" | "error" | "taken";

const api = (slug: string) => `/api/share/${encodeURIComponent(slug)}`;

const TOKEN_KEY = "protodrop:share-token";

/** Random token for this planner browser. The server lets only the browser that first published a link change or remove it. */
function ownerToken(): string {
  let t = window.localStorage.getItem(TOKEN_KEY);
  if (!t) {
    t = crypto.randomUUID();
    window.localStorage.setItem(TOKEN_KEY, t);
  }
  return t;
}

const remove = (slug: string) => fetch(api(slug), { method: "DELETE", headers: { "x-share-token": ownerToken() } }).catch(() => {});

export async function fetchShare(slug: string): Promise<ShareSnapshot | null> {
  try {
    const r = await fetch(api(slug), { cache: "no-store" });
    return r.ok ? ((await r.json()) as ShareSnapshot) : null;
  } catch {
    return null;
  }
}

export async function sendFeedback(slug: string, f: Omit<Feedback, "at">): Promise<"ok" | "not_found" | "error"> {
  try {
    const r = await fetch(`${api(slug)}/feedback`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f) });
    if (r.ok) return "ok";
    return r.status === 404 ? "not_found" : "error";
  } catch {
    return "error";
  }
}

/**
 * Copy uploaded 3D models from this browser's asset library to the server, so the client's phone can load them.
 * A model that cannot be sent leaves a stand-in shape on the client page; the rest of the proposal still works.
 */
async function sendModels(slug: string, ids: string[], mode: "blob" | "direct") {
  const { modelBlob } = await import("./asset-store");
  for (const id of ids) {
    const blob = await modelBlob(id);
    if (!blob) continue;
    const url = `${api(slug)}/models/${id}`;
    try {
      if (mode === "blob") {
        // on Vercel: straight to Blob storage (a function takes at most 4.5 MB), then ask the server to check it
        const { upload } = await import("@vercel/blob/client");
        await upload(`share-models/${slug}/${id}.glb`, blob, { access: "public", handleUploadUrl: url, clientPayload: ownerToken(), contentType: "model/gltf-binary" });
        await fetch(url, { method: "PUT", headers: { "x-share-token": ownerToken() } });
      } else {
        await fetch(url, { method: "PUT", headers: { "Content-Type": "model/gltf-binary", "x-share-token": ownerToken() }, body: blob });
      }
    } catch {
      /* this model stays a stand-in shape on the client page */
    }
  }
}

/** What the server copy needs; excludes fields that change without the planner editing (feedback, timestamps). */
function shareKey(ev: WeddingEvent, items: Item[]) {
  const used = new Set(ev.placements.map((p) => p.itemId));
  const { feedback: _f, updatedAt: _u, referenceImage: _r, ...rest } = ev;
  return JSON.stringify([rest, items.filter((i) => used.has(i.id))]);
}

/**
 * While an event is published: copy it to the app server (debounced after edits) and pull client responses every 5 s.
 * When it is unpublished or its link changes, remove the old server copy.
 */
export function useShareSync(ev: WeddingEvent | null, items: Item[]): SyncState {
  const [state, setState] = useState<SyncState>("off");
  const published = !!ev?.share.published && !!ev.share.slug;
  const slug = ev?.share.slug ?? "";
  const key = ev && published ? shareKey(ev, items) : "";
  const evRef = useRef(ev);
  const itemsRef = useRef(items);
  evRef.current = ev;
  itemsRef.current = items;
  const liveSlug = useRef<string | null>(null);

  // publish / update, and clean up an old slug
  useEffect(() => {
    if (!published) {
      if (liveSlug.current) {
        void remove(liveSlug.current);
        liveSlug.current = null;
      }
      setState("off");
      return;
    }
    if (liveSlug.current && liveSlug.current !== slug) {
      void remove(liveSlug.current);
    }
    setState("syncing");
    const t = setTimeout(async () => {
      const e = evRef.current;
      if (!e) return;
      try {
        const r = await fetch(api(slug), { method: "PUT", headers: { "Content-Type": "application/json", "x-share-token": ownerToken() }, body: JSON.stringify({ event: e, items: itemsRef.current }) });
        if (r.status === 403) return setState("taken");
        if (!r.ok) throw new Error(String(r.status));
        liveSlug.current = slug;
        const body = (await r.json()) as { feedback?: Feedback[]; missingModels?: string[]; modelUpload?: "blob" | "direct"; stored?: ShareStorage };
        if (body.stored) setStorage(body.stored);
        if (body.feedback?.length) mergeFeedback(e.id, body.feedback);
        if (body.missingModels?.length) await sendModels(slug, body.missingModels, body.modelUpload ?? "direct");
        setState("live");
      } catch {
        setState("error");
      }
    }, 600);
    return () => clearTimeout(t);
  }, [published, slug, key]);

  // pull responses from the client's phone
  useEffect(() => {
    if (!published) return;
    const id = ev?.id;
    const tick = async () => {
      const snap = await fetchShare(slug);
      if (snap && id) mergeFeedback(id, snap.feedback);
    };
    const h = setInterval(tick, 5000);
    return () => clearInterval(h);
  }, [published, slug, ev?.id]);

  return state;
}

/* Where the server keeps client pages, so the event page only warns about restarts when they are in memory. */
export type ShareStorage = "database" | "memory";
let storage: ShareStorage | null = null;
const storageSubs = new Set<() => void>();

function setStorage(s: ShareStorage) {
  if (storage === s) return;
  storage = s;
  storageSubs.forEach((f) => f());
}

export function useShareStorage(): ShareStorage | null {
  return useSyncExternalStore(
    (cb) => {
      storageSubs.add(cb);
      return () => storageSubs.delete(cb);
    },
    () => storage,
    () => null,
  );
}

/* Sync state per event, reported by components/ShareSync (mounted once in the workspace layout) and read by the event page. */
const states = new Map<string, SyncState>();
const subs = new Set<() => void>();

export function reportSync(eventId: string, s: SyncState) {
  if (states.get(eventId) === s) return;
  states.set(eventId, s);
  subs.forEach((f) => f());
}

export function useSyncState(eventId: string): SyncState {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => states.get(eventId) ?? "off",
    () => "off",
  );
}
