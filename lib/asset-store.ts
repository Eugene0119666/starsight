"use client";

import { useEffect, useSyncExternalStore } from "react";
import { assetIdFromHash, cleanName, isGlb, modelRefOf, nameFromFile, uploadKind, type Asset, type AssetKind } from "./assets";
import { shrinkImage } from "./image";
import type { TemplateSummary } from "./library";
import { sha256Hex } from "./sha256";

/**
 * Owner-scoped private asset library backed by `/api/assets` (stored in Vercel Private Blob / Neon / local private files),
 * plus owner-scoped saved event templates from `/api/library`.
 *
 * - Another device signed into the same account immediately sees all uploaded photos, 3D models, and saved templates.
 * - On Vercel with `PRIVATE_BLOB_READ_WRITE_TOKEN` (`uploadMode: "presigned"`), files upload straight to Vercel Private
 *   Blob via narrowly scoped `@vercel/blob` 2.9 private signed URLs (`/api/assets/upload` + `/api/assets/finalize`, with
 *   `allowOverwrite: false` and safe finalize retry), working cleanly above Vercel's 4.5 MB function body limit up to 50 MB.
 * - Locally / without Private Blob (`uploadMode: "direct"`), retains the simple multipart `POST /api/assets` path.
 * - Private assets are read strictly via owner-authenticated `/api/assets/[id]/content` (signed GET redirect on Private
 *   Blob, or direct stream locally) — never written to public Blob.
 * - Built-in models still come from `public/models` via authenticated `/api/models`.
 * - Legacy IndexedDB (`protodrop-assets`) is read ONLY when the signed-in user explicitly runs legacy import.
 */

export class AssetError extends Error {}

export interface AssetLibrary {
  uploads: Asset[];
  builtIn: Asset[];
  templates: TemplateSummary[];
  ready: boolean;
  error: string | null;
}

const EMPTY: AssetLibrary = { uploads: [], builtIn: [], templates: [], ready: false, error: null };
/** Use Vercel Blob multipart uploads above 5 MB for reliable direct transfers of large GLBs. */
const MULTIPART_THRESHOLD_BYTES = 5 * 1024 * 1024;
let snap: AssetLibrary = EMPTY;
const subs = new Set<() => void>();
let loading: Promise<void> | null = null;
let loadedForUser: string | null = null;
let uploadMode: "presigned" | "direct" = "direct";
let ownerPrefix: string | null = null;

const emit = (next: Partial<AssetLibrary>) => {
  snap = { ...snap, ...next };
  subs.forEach((f) => f());
};

export function clearAssetClientState() {
  loadedForUser = null;
  loading = null;
  uploadMode = "direct";
  ownerPrefix = null;
  snap = EMPTY;
  subs.forEach((f) => f());
}

export function setAssetClientUser(userId: string | null) {
  if (loadedForUser !== userId) {
    loadedForUser = userId;
    loading = null;
    uploadMode = "direct";
    ownerPrefix = null;
    snap = EMPTY;
    subs.forEach((f) => f());
  }
}

export const setTemplates = (templates: TemplateSummary[]) => emit({ templates });
export const currentTemplates = () => snap.templates;

/* ───────── reading ───────── */

async function fetchBuiltIn(): Promise<Asset[]> {
  try {
    const r = await fetch("/api/models", { cache: "no-store" });
    if (!r.ok) return [];
    const { models } = (await r.json()) as { models: { path: string; bytes: number; modifiedAt: number; thumb?: string | null }[] };
    return models.map((m) => ({
      id: m.path,
      kind: "model",
      name: nameFromFile(m.path.split("/").pop() ?? m.path),
      mime: "model/gltf-binary",
      bytes: m.bytes,
      createdAt: m.modifiedAt,
      thumb: m.thumb ?? null,
      builtIn: true,
    }));
  } catch {
    return [];
  }
}

async function fetchUserUploads(): Promise<Asset[]> {
  const r = await fetch("/api/assets", { cache: "no-store" });
  if (!r.ok) throw new Error("Could not load your assets.");
  const data = (await r.json()) as {
    assets?: Asset[];
    uploadMode?: "presigned" | "direct";
    ownerPrefix?: string;
  };
  uploadMode = data.uploadMode === "presigned" ? "presigned" : "direct";
  ownerPrefix = typeof data.ownerPrefix === "string" && data.ownerPrefix ? data.ownerPrefix : null;
  return Array.isArray(data.assets) ? data.assets : [];
}

async function fetchUserTemplates(): Promise<TemplateSummary[]> {
  try {
    const r = await fetch("/api/library", { cache: "no-store" });
    if (!r.ok) return [];
    const data = (await r.json()) as { templates?: TemplateSummary[] };
    return Array.isArray(data.templates) ? data.templates : [];
  } catch {
    return [];
  }
}

/** Load the library and saved templates once (or again with force). */
export function loadAssets(force = false): Promise<void> {
  if (loading && !force) return loading;
  loading = (async () => {
    const [builtIn, templates] = await Promise.all([fetchBuiltIn(), fetchUserTemplates()]);
    try {
      const uploads = await fetchUserUploads();
      emit({ uploads: uploads.sort((a, b) => b.createdAt - a.createdAt), builtIn, templates, ready: true, error: null });
    } catch {
      emit({ builtIn, templates, ready: true, error: "Could not load your private assets from the server." });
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

export async function uploadPrivateAssetBlob(input: {
  kind: AssetKind;
  name: string;
  fileName: string;
  mime: string;
  thumb: string | null;
  blob: Blob;
  bytes: Uint8Array;
}): Promise<{ asset: Asset; existed: boolean }> {
  if (!snap.ready) {
    await loadAssets();
  } else if (!ownerPrefix) {
    await loadAssets(true);
  }
  const normalizedMime = input.kind === "model" ? "model/gltf-binary" : input.mime || "image/jpeg";
  const assetId = assetIdFromHash(await sha256Hex(input.bytes));
  const cached = snap.uploads.find((x) => x.id === assetId);
  if (cached) {
    return { asset: cached, existed: true };
  }

  if (uploadMode === "presigned" && ownerPrefix) {
    const pathname = `${ownerPrefix}/${assetId}`;
    const { uploadPresigned } = await import("@vercel/blob/client");

    const runPresignedUpload = () =>
      uploadPresigned(pathname, input.blob, {
        access: "private",
        handleUploadUrl: "/api/assets/upload",
        clientPayload: JSON.stringify({
          kind: input.kind,
          assetId,
          mime: normalizedMime,
          size: input.bytes.length,
        }),
        contentType: normalizedMime,
        multipart: input.bytes.length > MULTIPART_THRESHOLD_BYTES,
      });

    const tryFinalize = async (): Promise<
      | { ok: true; data: { asset: Asset; existed: boolean } }
      | { ok: false; status: number; code?: string; message: string; transient: boolean }
    > => {
      try {
        const fin = await fetch("/api/assets/finalize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            assetId,
            kind: input.kind,
            name: input.name,
            mime: normalizedMime,
            thumb: input.thumb,
          }),
        });
        if (fin.ok) {
          return { ok: true, data: (await fin.json()) as { asset: Asset; existed: boolean } };
        }
        const b = (await fin.json().catch(() => null)) as { error?: string; message?: string } | null;
        return {
          ok: false,
          status: fin.status,
          code: b?.error,
          message: b?.message ?? "Could not verify the uploaded asset.",
          transient: fin.status >= 500 || fin.status === 429,
        };
      } catch {
        return {
          ok: false,
          status: 0,
          message: "Could not reach the server to verify the uploaded asset.",
          transient: true,
        };
      }
    };

    const finalizeWithRetry = async () => {
      const first = await tryFinalize();
      if (first.ok || !first.transient) return first;
      await new Promise((resolve) => setTimeout(resolve, 250));
      return tryFinalize();
    };

    let uploadedNow = false;
    let uploadErr: unknown = null;
    try {
      await runPresignedUpload();
      uploadedNow = true;
    } catch (e) {
      uploadErr = e;
    }

    if (!uploadedNow) {
      // With `allowOverwrite: false`, upload fails with 409/conflict if the blob was already uploaded
      // (previous upload succeeded before finalize failed, concurrent upload won, or already finalized).
      // Retry verification directly via /api/assets/finalize so finalize recovery works without overwrite.
      const recovered = await finalizeWithRetry();
      if (recovered.ok) return recovered.data;

      // If an unfinalized corrupt/mismatched blob occupied the pathname, finalize just deleted it (400/413);
      // perform one clean upload + finalize retry now that the path is clear.
      if (recovered.status === 400 || recovered.status === 413) {
        try {
          await runPresignedUpload();
        } catch (retryErr) {
          throw new AssetError(retryErr instanceof Error ? retryErr.message : "Could not upload that asset to private storage.");
        }
        const finalRetry = await finalizeWithRetry();
        if (finalRetry.ok) return finalRetry.data;
        throw new AssetError(finalRetry.message);
      }

      if (recovered.status === 404) {
        throw new AssetError(uploadErr instanceof Error ? uploadErr.message : "Could not upload that asset to private storage.");
      }
      throw new AssetError(recovered.message);
    }

    const finalized = await finalizeWithRetry();
    if (finalized.ok) return finalized.data;
    throw new AssetError(finalized.message);
  }

  const form = new FormData();
  form.set("file", new File([input.blob], input.fileName, { type: normalizedMime }));
  form.set("kind", input.kind);
  form.set("name", input.name);
  if (input.thumb) form.set("thumb", input.thumb);

  const r = await fetch("/api/assets", { method: "POST", body: form });
  if (!r.ok) {
    const b = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new AssetError(b?.message ?? "Could not upload that asset.");
  }
  return (await r.json()) as { asset: Asset; existed: boolean };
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

  const result = await uploadPrivateAssetBlob({
    kind: k.kind,
    name: nameFromFile(file.name),
    fileName: file.name,
    mime: blob.type || (k.kind === "model" ? "model/gltf-binary" : "image/jpeg"),
    thumb,
    blob,
    bytes,
  });
  if (!snap.uploads.some((x) => x.id === result.asset.id)) {
    emit({ uploads: [result.asset, ...snap.uploads] });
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

export async function setVenuePrice(id: string, priceSen: number): Promise<void> {
  const asset = snap.uploads.find((model) => model.id === id && model.kind === "model");
  if (!asset) throw new AssetError("The venue’s GLB is not in Assets.");
  const r = await fetch(`/api/assets/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ venuePriceSen: priceSen }),
  });
  if (!r.ok) {
    const b = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new AssetError(b?.message ?? "Could not save the venue price.");
  }
  const { asset: next } = (await r.json()) as { asset: Asset };
  emit({ uploads: snap.uploads.map((model) => (model.id === id ? next : model)) });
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
      const normalizedMime = meta.kind === "model" ? "model/gltf-binary" : meta.mime || "image/jpeg";
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const typedBlob = new Blob([bytes], { type: normalizedMime });
      try {
        const res = await uploadPrivateAssetBlob({
          kind: meta.kind,
          name: meta.name,
          fileName: `${meta.name}.${ext}`,
          mime: normalizedMime,
          thumb: meta.thumb ?? null,
          blob: typedBlob,
          bytes,
        });
        if (!res.existed) imported++;
      } catch {
        /* skip unreadable or invalid legacy entry */
      }
    }
    db.close();
    await loadAssets(true);
    return imported;
  } catch {
    return 0;
  }
}
