"use client";

import { useEffect, useSyncExternalStore } from "react";
import { cleanName, isGlb, modelRefOf, nameFromFile, uploadKind, type Asset } from "./assets";
import { shrinkImage } from "./image";

/**
 * Owner-scoped private asset library backed by `/api/assets` (stored in Neon / Vercel Private Blob / local private files).
 *
 * - Another device signed into the same account immediately sees all uploaded photos and 3D models.
 * - Private assets are served strictly via authenticated `/api/assets/[id]/content` (never public Blob).
 * - Built-in models still come from `public/models` via authenticated `/api/models`.
 * - Legacy IndexedDB (`protodrop-assets`) is read ONLY when the signed-in user explicitly runs legacy import.
 */

export class AssetError extends Error {}

export interface AssetLibrary {
  uploads: Asset[];
  builtIn: Asset[];
  ready: boolean;
  error: string | null;
}

const EMPTY: AssetLibrary = { uploads: [], builtIn: [], ready: false, error: null };
let snap: AssetLibrary = EMPTY;
const subs = new Set<() => void>();
let loading: Promise<void> | null = null;
let loadedForUser: string | null = null;

const emit = (next: Partial<AssetLibrary>) => {
  snap = { ...snap, ...next };
  subs.forEach((f) => f());
};

export function clearAssetClientState() {
  loadedForUser = null;
  loading = null;
  snap = EMPTY;
  subs.forEach((f) => f());
}

export function setAssetClientUser(userId: string | null) {
  if (loadedForUser !== userId) {
    loadedForUser = userId;
    loading = null;
    snap = EMPTY;
    subs.forEach((f) => f());
  }
}

/* ───────── reading ───────── */

async function fetchBuiltIn(): Promise<Asset[]> {
  try {
    const r = await fetch("/api/models", { cache: "no-store" });
    if (!r.ok) return [];
    const { models } = (await r.json()) as { models: { path: string; bytes: number; modifiedAt: number }[] };
    return models.map((m) => ({
      id: m.path,
      kind: "model",
      name: nameFromFile(m.path.split("/").pop() ?? m.path),
      mime: "model/gltf-binary",
      bytes: m.bytes,
      createdAt: m.modifiedAt,
      thumb: null,
      builtIn: true,
    }));
  } catch {
    return [];
  }
}

async function fetchUserUploads(): Promise<Asset[]> {
  const r = await fetch("/api/assets", { cache: "no-store" });
  if (!r.ok) throw new Error("Could not load your assets.");
  const { assets } = (await r.json()) as { assets: Asset[] };
  return Array.isArray(assets) ? assets : [];
}

/** Load the library once (or again with force). */
export function loadAssets(force = false): Promise<void> {
  if (loading && !force) return loading;
  loading = (async () => {
    const builtIn = await fetchBuiltIn();
    try {
      const uploads = await fetchUserUploads();
      emit({ uploads: uploads.sort((a, b) => b.createdAt - a.createdAt), builtIn, ready: true, error: null });
    } catch {
      emit({ builtIn, ready: true, error: "Could not load your private assets from the server." });
    }
  })();
  return loading;
}

/** The whole library, live. Loads it on first use. */
export function useAssets(): AssetLibrary {
  const s = useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => snap,
    () => EMPTY,
  );
  useEffect(() => {
    void loadAssets();
  }, []);
  return s;
}

/** The asset an item's model reference points at, if the library has it. */
export const findModel = (lib: AssetLibrary, ref: string | null) =>
  ref ? [...lib.uploads, ...lib.builtIn].find((a) => a.kind === "model" && modelRefOf(a) === ref) : undefined;

export const privateAssetContentUrl = (id: string) => `/api/assets/${encodeURIComponent(id)}/content`;

async function blobOf(id: string): Promise<Blob | null> {
  try {
    const r = await fetch(privateAssetContentUrl(id), { cache: "no-store" });
    if (!r.ok) return null;
    return await r.blob();
  } catch {
    return null;
  }
}

/** A saved private photo as a data URL, ready to copy into an item or event. */
export async function photoDataUrl(id: string): Promise<string | null> {
  const b = await blobOf(id);
  if (!b) return null;
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => resolve(null);
    r.readAsDataURL(b);
  });
}

/** Same-origin authenticated URL three.js can load the signed-in owner's private model from. */
export async function modelObjectUrl(id: string): Promise<string | null> {
  return privateAssetContentUrl(id);
}

export const modelBlob = blobOf;

const thumbJobs = new Map<string, Promise<string | null>>();

/** A picture of a built-in model, drawn once per session. */
export function builtInThumb(a: Asset): Promise<string | null> {
  const key = `${a.id}|${a.bytes}`;
  let job = thumbJobs.get(key);
  if (!job) {
    job = (async () => {
      try {
        const { renderModelThumb } = await import("./model-thumb");
        return await renderModelThumb(a.id);
      } catch {
        return null;
      }
    })();
    thumbJobs.set(key, job);
  }
  return job;
}

/* ───────── writing ───────── */

function dataUrlToBlob(dataUrl: string): Blob {
  const [head, body] = dataUrl.split(",");
  const mime = /data:([^;]+)/.exec(head)?.[1] ?? "application/octet-stream";
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/**
 * Add a photo or GLB to the authenticated user's private asset library.
 * Photos are resized to 900 px first; models are validated as GLB and thumbnailed before uploading.
 */
export async function addFile(file: File): Promise<{ asset: Asset; dataUrl: string | null; existed: boolean }> {
  const k = uploadKind(file);
  if ("error" in k) throw new AssetError(k.error);

  let blob: Blob;
  let dataUrl: string | null = null;
  if (k.kind === "photo") {
    try {
      dataUrl = await shrinkImage(file);
    } catch {
      throw new AssetError("Could not read that photo.");
    }
    blob = dataUrlToBlob(dataUrl);
  } else {
    blob = new Blob([await file.arrayBuffer()], { type: "model/gltf-binary" });
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (k.kind === "model" && !isGlb(bytes)) throw new AssetError("That file is not a GLB 3D model.");

  let thumb: string | null = null;
  if (k.kind === "photo") {
    thumb = await shrinkImage(blob, 240, 0.8).catch(() => null);
  } else {
    const url = URL.createObjectURL(blob);
    try {
      const { renderModelThumb } = await import("./model-thumb");
      thumb = await renderModelThumb(url);
    } catch {
      throw new AssetError("That GLB could not be opened. Export it again, or shrink it with npm run shrink-model.");
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const form = new FormData();
  form.set("file", new File([blob], file.name, { type: blob.type }));
  form.set("kind", k.kind);
  form.set("name", nameFromFile(file.name));
  if (thumb) form.set("thumb", thumb);

  const r = await fetch("/api/assets", { method: "POST", body: form });
  if (!r.ok) {
    const b = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new AssetError(b?.message ?? "Could not upload that asset.");
  }
  const result = (await r.json()) as { asset: Asset; existed: boolean };
  if (!result.existed) {
    emit({ uploads: [result.asset, ...snap.uploads.filter((x) => x.id !== result.asset.id)] });
  }
  return { asset: result.asset, dataUrl, existed: result.existed };
}

export async function renameAsset(id: string, name: string): Promise<void> {
  const clean = cleanName(name);
  const a = snap.uploads.find((x) => x.id === id);
  if (!clean || !a || a.name === clean) return;
  const r = await fetch(`/api/assets/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: clean }),
  });
  if (!r.ok) return;
  const { asset } = (await r.json()) as { asset: Asset };
  emit({ uploads: snap.uploads.map((x) => (x.id === id ? asset : x)) });
}

export async function deleteAsset(id: string): Promise<void> {
  const r = await fetch(`/api/assets/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!r.ok) {
    const b = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new AssetError(b?.message ?? "Could not delete asset.");
  }
  emit({ uploads: snap.uploads.filter((x) => x.id !== id) });
}

/* ───────── explicit legacy IndexedDB import ───────── */

const LEGACY_IDB_NAME = "protodrop-assets";

/** Upload any photos or GLBs stored in legacy browser IndexedDB into the signed-in user's private server library. */
export async function importLegacyIndexedDbAssets(): Promise<number> {
  if (typeof indexedDB === "undefined") return 0;
  try {
    const db = await new Promise<IDBDatabase | null>((resolve) => {
      const req = indexedDB.open(LEGACY_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        req.transaction?.abort();
        resolve(null);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
    if (!db || !db.objectStoreNames.contains("meta") || !db.objectStoreNames.contains("blobs")) return 0;
    const metas = await new Promise<Asset[]>((resolve, reject) => {
      const req = db.transaction("meta", "readonly").objectStore("meta").getAll();
      req.onsuccess = () => resolve((req.result as Asset[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    let imported = 0;
    for (const meta of metas) {
      const blob = await new Promise<Blob | undefined>((resolve, reject) => {
        const req = db.transaction("blobs", "readonly").objectStore("blobs").get(meta.id);
        req.onsuccess = () => resolve(req.result as Blob | undefined);
        req.onerror = () => reject(req.error);
      });
      if (!blob) continue;
      const ext = meta.kind === "model" ? "glb" : "jpg";
      const form = new FormData();
      form.set("file", new File([blob], `${meta.name}.${ext}`, { type: meta.mime }));
      form.set("kind", meta.kind);
      form.set("name", meta.name);
      if (meta.thumb) form.set("thumb", meta.thumb);
      const r = await fetch("/api/assets", { method: "POST", body: form });
      if (r.ok) {
        const res = (await r.json()) as { existed?: boolean };
        if (!res.existed) imported++;
      }
    }
    db.close();
    await loadAssets(true);
    return imported;
  } catch {
    return 0;
  }
}
