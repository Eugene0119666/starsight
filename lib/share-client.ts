"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { mergeFeedback } from "./store";
import type { ShareSnapshot } from "./share-server";
import type { Feedback, Item, WeddingEvent } from "./types";

/** Talks to app/api/share. Planner actions authenticate via the server session cookie; guest reads & revision-scoped responses stay public. */

export type SyncState = "off" | "syncing" | "live" | "error" | "taken" | "legacy_claim";

const api = (slug: string) => `/api/share/${encodeURIComponent(slug)}`;
const LEGACY_TOKEN_KEY = "protodrop:share-token";

export function readLegacyShareToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(LEGACY_TOKEN_KEY);
}

const remove = (slug: string) => fetch(api(slug), { method: "DELETE" }).catch(() => {});

export async function claimLegacySlug(slug: string): Promise<"ok" | "invalid" | "error"> {
  const legacyToken = readLegacyShareToken();
  if (!legacyToken) return "invalid";
  try {
    const r = await fetch(`${api(slug)}/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ legacyToken }),
    });
    if (r.ok) return "ok";
    return r.status === 403 ? "invalid" : "error";
  } catch {
    return "error";
  }
}

export async function fetchShare(slug: string): Promise<ShareSnapshot | null> {
  try {
    const r = await fetch(api(slug), { cache: "no-store" });
    return r.ok ? ((await r.json()) as ShareSnapshot) : null;
  } catch {
    return null;
  }
}

export async function sendFeedback(
  slug: string,
  f: Omit<Feedback, "at" | "revision">,
  revision: number,
): Promise<"ok" | "not_found" | "stale_revision" | "error"> {
  try {
    const r = await fetch(`${api(slug)}/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...f, revision }),
    });
    if (r.ok) return "ok";
    if (r.status === 404) return "not_found";
    if (r.status === 409) return "stale_revision";
    return "error";
  } catch {
    return "error";
  }
}

/**
 * Copy any explicitly published 3D models not already promoted server-side to the published share route.
 * Private draft assets that are not used by the published share are never uploaded here.
 */
async function sendModels(slug: string, ids: string[], mode: "blob" | "direct") {
  const { modelBlob } = await import("./asset-store");
  for (const id of ids) {
    const blob = await modelBlob(id);
    if (!blob) continue;
    const url = `${api(slug)}/models/${id}`;
    try {
      if (mode === "blob") {
        const { upload } = await import("@vercel/blob/client");
        await upload(`share-models/${slug}/${id}.glb`, blob, {
          access: "public",
          handleUploadUrl: url,
          contentType: "model/gltf-binary",
        });
        await fetch(url, { method: "PUT" });
      } else {
        await fetch(url, { method: "PUT", headers: { "Content-Type": "model/gltf-binary" }, body: blob });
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
        const r = await fetch(api(slug), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ event: e, items: itemsRef.current }),
        });
        if (r.status === 403) {
          const b = (await r.json().catch(() => null)) as { error?: string } | null;
          return setState(b?.error === "legacy_claim_required" ? "legacy_claim" : "taken");
        }
        if (!r.ok) throw new Error(String(r.status));
        liveSlug.current = slug;
        const body = (await r.json()) as {
          feedback?: Feedback[];
          missingModels?: string[];
          modelUpload?: "blob" | "direct";
          stored?: ShareStorage;
        };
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

  // Pull responses from the client's phone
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
