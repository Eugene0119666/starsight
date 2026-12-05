"use client";

import { useEffect, useSyncExternalStore } from "react";
import { assetIdFromHash, cleanName, isGlb, modelRefOf, nameFromFile, uploadKind, type Asset } from "./assets";
import { onKeySaved } from "./hi3d/client";
import { shrinkImage } from "./image";
import { planSync, type LibraryAsset, type TemplateSummary } from "./library";
import { sha256Hex } from "./sha256";

/**
 * The asset library in this browser. Files live in IndexedDB, which holds far more than localStorage, so a 3D
 * model fits; built-in models come from public/models.
 *
 * With the studio key typed on the Assets page, the library is also kept on the app server (lib/library-client.ts):
 * new files are uploaded in the background, files saved from another laptop are listed at once and downloaded the
 * first time they are used, and renames and deletions reach the other laptops at their next load. Without the key,
 * nothing leaves the browser except the models a published proposal uses (see lib/share-client.ts).
 */

export class AssetError extends Error {}

/** The studio library on the app server, as this browser sees it. */
export interface CloudState {
  /** off: no key on the server; key: this browser has not typed it; storage: the server lacks Neon or Blob. */
  state: "idle" | "off" | "key" | "storage" | "syncing" | "synced" | "error";
  message: string | null;
  usedBytes: number;
  maxBytes: number;
  /** Uploads still to send. */
  pending: number;
  templates: TemplateSummary[];
}

export interface AssetLibrary {
  uploads: Asset[];
  builtIn: Asset[];
  ready: boolean;
  /** Set when this browser cannot keep files, for example some private windows. */
  error: string | null;
  cloud: CloudState;
}

const NO_CLOUD: CloudState = { state: "idle", message: null, usedBytes: 0, maxBytes: 0, pending: 0, templates: [] };
const EMPTY: AssetLibrary = { uploads: [], builtIn: [], ready: false, error: null, cloud: NO_CLOUD };
let snap: AssetLibrary = EMPTY;
const subs = new Set<() => void>();
let loading: Promise<void> | null = null;

const emit = (next: Partial<AssetLibrary>) => {
  snap = { ...snap, ...next };
  subs.forEach((f) => f());
};
const emitCloud = (next: Partial<CloudState>) => emit({ cloud: { ...snap.cloud, ...next } });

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
  if (!loading) onKeySaved(() => void syncLibrary());
  loading = (async () => {
    const builtIn = await fetchBuiltIn();
    try {
      const uploads = (await done((await store("meta")).getAll())) as Asset[];
      emit({ uploads: uploads.sort((a, b) => b.createdAt - a.createdAt), builtIn, ready: true, error: null });
    } catch {
      emit({ builtIn, ready: true, error: "This browser cannot keep assets here (a private window, or storage is off)." });
      return;
    }
    void syncLibrary();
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

async function localBlob(id: string): Promise<Blob | null> {
  try {
    return ((await done((await store("blobs")).get(id))) as Blob | undefined) ?? null;
  } catch {
    return null;
  }
}

const downloads = new Map<string, Promise<Blob | null>>();

/** The file, from this browser, else downloaded once from the studio library and kept here. */
async function blobOf(id: string): Promise<Blob | null> {
  const here = await localBlob(id);
  if (here) return here;
  if (!downloads.has(id)) {
    const job = (async () => {
      await loadAssets(); // starts the first sync on a page that has not shown the library yet
      await syncing;
      const remote = remoteAssets.get(id);
      if (!remote) return null;
      try {
        const { library } = await import("./library-client");
        const blob = await library.download(remote);
        await done((await store("blobs", "readwrite")).put(blob, id));
        return blob;
      } catch {
        return null;
      }
    })();
    downloads.set(id, job);
    void job.finally(() => downloads.delete(id));
  }
  return downloads.get(id)!;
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
  if (listInfo) queueUpload(asset.id);
  return { asset, dataUrl, existed: false };
}

export async function renameAsset(id: string, name: string): Promise<void> {
  const clean = cleanName(name);
  const a = snap.uploads.find((x) => x.id === id);
  if (!clean || !a || a.name === clean) return;
  const next = { ...a, name: clean };
  await done((await store("meta", "readwrite")).put(next));
  emit({ uploads: snap.uploads.map((x) => (x.id === id ? next : x)) });
  if (a.synced) await remote((lib) => lib.rename(id, clean));
}

export async function setVenuePrice(id: string, priceSen: number): Promise<void> {
  const asset = snap.uploads.find((model) => model.id === id && model.kind === "model");
  if (!asset) throw new AssetError("The venue’s GLB is not in Assets.");
  const next = { ...asset, venuePriceSen: priceSen };
  await done((await store("meta", "readwrite")).put(next));
  emit({ uploads: snap.uploads.map((model) => model.id === id ? next : model) });
}

/** Remove it from this browser only. */
async function dropLocal(id: string): Promise<void> {
  const t = (await db()).transaction(["meta", "blobs"], "readwrite");
  t.objectStore("meta").delete(id);
  t.objectStore("blobs").delete(id);
  await committed(t);
  const url = objectUrls.get(id);
  if (url) URL.revokeObjectURL(url);
  objectUrls.delete(id);
  emit({ uploads: snap.uploads.filter((x) => x.id !== id) });
}

/** Remove it here and, when it was saved there, from the studio library (other laptops drop it at their next load). */
export async function deleteAsset(id: string): Promise<void> {
  const a = snap.uploads.find((x) => x.id === id);
  await dropLocal(id);
  if (a?.synced) {
    await remote((lib) => lib.remove(id));
    remoteAssets.delete(id);
    emitCloud({ usedBytes: Math.max(0, snap.cloud.usedBytes - a.bytes) });
  }
}

/* ───────── the studio library on the app server ───────── */

/** Records of the files in the studio library, from the last sync. */
const remoteAssets = new Map<string, LibraryAsset>();
let listInfo: { mode: "cloud" | "local"; folder: string } | null = null;
let syncing: Promise<void> = Promise.resolve();
let uploads: Promise<void> = Promise.resolve();

async function remote(f: (lib: typeof import("./library-client").library) => Promise<unknown>): Promise<void> {
  if (!listInfo) return;
  try {
    const { library } = await import("./library-client");
    await f(library);
  } catch (e) {
    emitCloud({ message: e instanceof Error ? e.message : "The studio library did not answer." });
  }
}

/**
 * Bring this browser and the studio library in step: list what the library holds, add records for files saved from
 * another laptop (their files come when first used), drop files deleted elsewhere, take renames, and queue this
 * browser's new files for upload. Runs on every load, and again after the studio key is typed.
 */
export function syncLibrary(): Promise<void> {
  syncing = (async () => {
    const { library, LibraryError } = await import("./library-client");
    emitCloud({ state: "syncing", message: null });
    let list;
    try {
      list = await library.list();
    } catch (e) {
      const code = e instanceof LibraryError ? e.code : "error";
      listInfo = null;
      remoteAssets.clear();
      emitCloud({ state: code === "off" || code === "key" || code === "storage" ? code : "error", message: e instanceof Error ? e.message : null, templates: [] });
      return;
    }
    listInfo = { mode: list.mode, folder: list.folder };
    remoteAssets.clear();
    list.assets.forEach((a) => remoteAssets.set(a.id, a));
    const plan = planSync(snap.uploads, list.assets);
    for (const id of plan.removed) await dropLocal(id).catch(() => {});

    const added: Asset[] = plan.add.map((id) => {
      const r = remoteAssets.get(id)!;
      return { id: r.id, kind: r.kind, name: r.name, mime: r.mime, bytes: r.bytes, createdAt: r.createdAt, thumb: r.thumb, builtIn: false, synced: true };
    });
    const changed = new Map<string, Asset>();
    for (const a of snap.uploads) {
      const r = remoteAssets.get(a.id);
      if (!r) continue;
      if (!a.synced) changed.set(a.id, { ...a, synced: true }); // the same file was saved from another laptop
      else if (r.name !== a.name) changed.set(a.id, { ...a, name: r.name }); // renamed there
    }
    if (added.length || changed.size) {
      const t = (await db()).transaction("meta", "readwrite");
      [...added, ...changed.values()].forEach((a) => t.objectStore("meta").put(a));
      await committed(t);
    }
    emit({ uploads: [...added, ...snap.uploads.map((a) => changed.get(a.id) ?? a)].sort((a, b) => b.createdAt - a.createdAt) });
    emitCloud({ state: "synced", message: null, usedBytes: list.usedBytes, maxBytes: list.maxBytes, templates: list.templates });
    plan.upload.forEach(queueUpload);
  })();
  return syncing;
}

/** Upload one file to the studio library, one at a time in the background. */
function queueUpload(id: string) {
  emitCloud({ pending: snap.cloud.pending + 1 });
  uploads = uploads.then(async () => {
    try {
      const a = snap.uploads.find((x) => x.id === id);
      const blob = a && !a.synced && listInfo ? await localBlob(id) : null;
      if (!a || !blob || !listInfo) return;
      const { library, metaOf } = await import("./library-client");
      const url = await library.upload(a, blob, listInfo);
      remoteAssets.set(id, { ...metaOf(a), url });
      const next = { ...a, synced: true };
      await done((await store("meta", "readwrite")).put(next));
      emit({ uploads: snap.uploads.map((x) => (x.id === id ? next : x)) });
      emitCloud({ usedBytes: snap.cloud.usedBytes + a.bytes, message: null });
    } catch (e) {
      emitCloud({ message: e instanceof Error ? e.message : "An upload to the studio library failed." });
    } finally {
      emitCloud({ pending: Math.max(0, snap.cloud.pending - 1) });
    }
  });
}

/** The template list after a template is saved or deleted here. */
export const setTemplates = (templates: TemplateSummary[]) => emitCloud({ templates });
export const currentTemplates = () => snap.cloud.templates;
