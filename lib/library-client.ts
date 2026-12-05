"use client";

import type { Asset } from "./assets";
import { savedKey } from "./hi3d/client";
import { libraryFilePath, type AssetMeta, type LibraryAsset, type Template, type TemplateSummary } from "./library";

/**
 * The browser side of the studio library (lib/server/library-store.ts): calls to /api/library with the studio key
 * this browser was given on the Assets page. lib/asset-store.ts keeps the browser's copy in step with it.
 */

export interface LibraryList {
  mode: "cloud" | "local";
  folder: string;
  maxBytes: number;
  usedBytes: number;
  assets: LibraryAsset[];
  templates: TemplateSummary[];
}

export class LibraryError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

const headers = (json = false): Record<string, string> => ({ "x-studio-key": savedKey(), ...(json ? { "Content-Type": "application/json" } : {}) });

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const r = await fetch(`/api/library${path}`, { cache: "no-store", ...init, headers: { ...headers(typeof init.body === "string"), ...(init.headers as Record<string, string> | undefined) } }).catch(() => {
    throw new LibraryError("Could not reach the app server.", "network");
  });
  if (r.ok) return r;
  const b = (await r.json().catch(() => null)) as { error?: string; message?: string } | null;
  throw new LibraryError(b?.message ?? `The server answered ${r.status}.`, b?.error ?? "server");
}

export const metaOf = (a: Asset): AssetMeta => ({ id: a.id, kind: a.kind, name: a.name, mime: a.mime, bytes: a.bytes, thumb: a.thumb, createdAt: a.createdAt });

export const library = {
  list: async () => (await call("")).json() as Promise<LibraryList>,

  /** Store the file, then the record. Returns the file's public URL in the cloud, or null on a laptop server. */
  async upload(a: Asset, blob: Blob, list: Pick<LibraryList, "mode" | "folder">): Promise<string | null> {
    const meta = metaOf(a);
    let url: string | null = null;
    if (list.mode === "cloud") {
      const { upload } = await import("@vercel/blob/client");
      const r = await upload(libraryFilePath(list.folder, a.id, a.kind, a.mime), blob, {
        access: "public",
        handleUploadUrl: `/api/library/assets/${a.id}/upload`,
        clientPayload: JSON.stringify(meta),
        headers: headers(),
        contentType: a.mime,
      }).catch((e: unknown) => {
        throw new LibraryError(e instanceof Error && /full/.test(e.message) ? "The library is full. Delete some assets first." : "The file could not be uploaded.", "upload");
      });
      url = r.url;
    } else {
      const q = new URLSearchParams({ kind: a.kind, mime: a.mime });
      await call(`/assets/${a.id}/file?${q}`, { method: "PUT", body: blob, headers: { "Content-Type": a.mime } });
    }
    await call(`/assets/${a.id}`, { method: "PUT", body: JSON.stringify({ asset: meta, url }) });
    return url;
  },

  /** The file of an asset saved from another laptop. */
  async download(a: Pick<LibraryAsset, "id" | "url">): Promise<Blob> {
    const r = a.url ? await fetch(a.url).catch(() => null) : await call(`/assets/${a.id}/file`).catch(() => null);
    if (!r?.ok) throw new LibraryError("The file could not be downloaded from the library.", "download");
    return r.blob();
  },

  rename: (id: string, name: string) => call(`/assets/${id}`, { method: "PATCH", body: JSON.stringify({ name }) }),
  remove: (id: string) => call(`/assets/${id}`, { method: "DELETE" }),

  template: async (id: string) => (await call(`/templates/${id}`)).json() as Promise<Template>,
  saveTemplate: (t: Template) => call(`/templates/${t.id}`, { method: "PUT", body: JSON.stringify(t) }),
  removeTemplate: (id: string) => call(`/templates/${id}`, { method: "DELETE" }),
};
