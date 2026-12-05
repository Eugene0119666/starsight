"use client";

import { useEffect, useSyncExternalStore } from "react";
import { assetIdFromHash, cleanName, isGlb, modelRefOf, nameFromFile, uploadKind, type Asset } from "./assets";
import { shrinkImage } from "./image";
import { sha256Hex } from "./sha256";

/**
 * The asset library in this browser. Files live in IndexedDB, which holds far more than localStorage, so a 3D
 * model fits; built-in models come from public/models. Nothing leaves the browser except the models a published
 * proposal uses (see lib/share-client.ts). Clearing site data empties the library.
 */

export class AssetError extends Error {}

export interface AssetLibrary {
  uploads: Asset[];
  builtIn: Asset[];
  ready: boolean;
  /** Set when this browser cannot keep files, for example some private windows. */
  error: string | null;
}

const EMPTY: AssetLibrary = { uploads: [], builtIn: [], ready: false, error: null };
let snap: AssetLibrary = EMPTY;
const subs = new Set<() => void>();
let loading: Promise<void> | null = null;

const emit = (next: Partial<AssetLibrary>) => {
  snap = { ...snap, ...next };
  subs.forEach((f) => f());
};

/* ───────── IndexedDB ───────── */

const DB_NAME = "protodrop-assets";
let dbp: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("no IndexedDB"));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore("meta", { keyPath: "id" });
      d.createObjectStore("blobs");
      d.createObjectStore("thumbs"); // pictures of the built-in models, keyed by path and size
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  dbp.catch(() => (dbp = null));
  return dbp;
}

const done = <T,>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const committed = (t: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error ?? new Error("aborted"));
  });

async function store(name: "meta" | "blobs" | "thumbs", mode: IDBTransactionMode = "readonly") {
  return (await db()).transaction(name, mode).objectStore(name);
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

/** Load the library once (or again with force). */
export function loadAssets(force = false): Promise<void> {
  if (loading && !force) return loading;
  loading = (async () => {
    const builtIn = await fetchBuiltIn();
    try {
      const uploads = (await done((await store("meta")).getAll())) as Asset[];
      emit({ uploads: uploads.sort((a, b) => b.createdAt - a.createdAt), builtIn, ready: true, error: null });
    } catch {
      emit({ builtIn, ready: true, error: "This browser cannot keep assets here (a private window, or storage is off)." });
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
export const findModel = (lib: AssetLibrary, ref: string | null) => (ref ? [...lib.uploads, ...lib.builtIn].find((a) => a.kind === "model" && modelRefOf(a) === ref) : undefined);

async function blobOf(id: string): Promise<Blob | null> {
  try {
    return ((await done((await store("blobs")).get(id))) as Blob | undefined) ?? null;
  } catch {
    return null;
  }
}

/** A saved photo as a data URL, ready to copy into an item or event. */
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

const objectUrls = new Map<string, string>();

/** A URL three.js can load a saved model from, for as long as the page is open. */
export async function modelObjectUrl(id: string): Promise<string | null> {
  const cached = objectUrls.get(id);
  if (cached) return cached;
  const b = await blobOf(id);
  if (!b) return null;
  const url = URL.createObjectURL(b);
  objectUrls.set(id, url);
  return url;
}

export const modelBlob = blobOf;

const thumbJobs = new Map<string, Promise<string | null>>();

/** A picture of a built-in model, drawn once and kept. */
export function builtInThumb(a: Asset): Promise<string | null> {
  const key = `${a.id}|${a.bytes}`;
  let job = thumbJobs.get(key);
  if (!job) {
    job = (async () => {
      try {
        const kept = (await done((await store("thumbs")).get(key))) as string | undefined;
        if (kept) return kept;
      } catch {
        /* draw it anyway */
      }
      try {
        const { renderModelThumb } = await import("./model-thumb");
        const pic = await renderModelThumb(a.id);
        void store("thumbs", "readwrite").then((s) => s.put(pic, key)).catch(() => {});
        return pic;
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
 * Add a photo or GLB to the library. Photos are resized to 900 px first, as everywhere else in the app.
 * Adding the same file again returns the saved one. For a photo, `dataUrl` is ready to put on an item.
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
  const id = assetIdFromHash(await sha256Hex(bytes));

  await loadAssets();
  if (snap.error) throw new AssetError(snap.error);
  const existing = snap.uploads.find((a) => a.id === id);
  if (existing) return { asset: existing, dataUrl, existed: true };

  let thumb: string;
  if (k.kind === "photo") {
    thumb = await shrinkImage(blob, 240, 0.8);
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

  const asset: Asset = { id, kind: k.kind, name: nameFromFile(file.name), mime: blob.type, bytes: bytes.length, createdAt: Date.now(), thumb, builtIn: false };
  try {
    const t = (await db()).transaction(["meta", "blobs"], "readwrite");
    t.objectStore("meta").put(asset);
    t.objectStore("blobs").put(blob, id);
    await committed(t);
  } catch {
    throw new AssetError("The browser has no room for that file. Delete some assets and try again.");
  }
  // ask the browser not to clear the library when space runs low
  void navigator.storage?.persist?.().catch(() => {});
  emit({ uploads: [asset, ...snap.uploads] });
  return { asset, dataUrl, existed: false };
}

export async function renameAsset(id: string, name: string): Promise<void> {
  const clean = cleanName(name);
  const a = snap.uploads.find((x) => x.id === id);
  if (!clean || !a || a.name === clean) return;
  const next = { ...a, name: clean };
  await done((await store("meta", "readwrite")).put(next));
  emit({ uploads: snap.uploads.map((x) => (x.id === id ? next : x)) });
}

export async function setVenuePrice(id: string, priceSen: number): Promise<void> {
  const asset = snap.uploads.find((model) => model.id === id && model.kind === "model");
  if (!asset) throw new AssetError("The venue’s GLB is not in Assets.");
  const next = { ...asset, venuePriceSen: priceSen };
  await done((await store("meta", "readwrite")).put(next));
  emit({ uploads: snap.uploads.map((model) => model.id === id ? next : model) });
}

export async function deleteAsset(id: string): Promise<void> {
  const t = (await db()).transaction(["meta", "blobs"], "readwrite");
  t.objectStore("meta").delete(id);
  t.objectStore("blobs").delete(id);
  await committed(t);
  const url = objectUrls.get(id);
  if (url) URL.revokeObjectURL(url);
  objectUrls.delete(id);
  emit({ uploads: snap.uploads.filter((x) => x.id !== id) });
}
