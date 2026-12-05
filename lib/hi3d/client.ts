"use client";

/**
 * The browser side of the Hi3D connection: calls to /api/hi3d with the admin key this browser was given, and the
 * models still being made, kept so a reload does not lose a model that has already cost credits.
 */

const KEY = "protodrop:hi3d-key";
const PENDING = "protodrop:hi3d-pending";

export const savedKey = () => (typeof localStorage === "undefined" ? "" : (localStorage.getItem(KEY) ?? ""));
export const saveKey = (k: string) => (k ? localStorage.setItem(KEY, k.trim()) : localStorage.removeItem(KEY));

export class Hi3dCallError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

async function call(path: string, init?: { method?: string; body?: unknown }): Promise<Response> {
  const r = await fetch(`/api/hi3d/${path}`, {
    method: init?.method ?? "GET",
    headers: { "x-hi3d-key": savedKey(), ...(init?.body ? { "Content-Type": "application/json" } : {}) },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  }).catch(() => {
    throw new Hi3dCallError("Could not reach the app server.", "network");
  });
  if (r.ok) return r;
  const b = (await r.json().catch(() => null)) as { error?: string; message?: string } | null;
  throw new Hi3dCallError(b?.message ?? `The server answered ${r.status}.`, b?.error ?? "server");
}

const json = async <T,>(path: string, init?: { method?: string; body?: unknown }) => (await call(path, init)).json() as Promise<T>;

export interface Hi3dStatus {
  connected: boolean;
  connectedAt: number | null;
  balance: number | null;
  maxCredits: number;
}
export interface Hi3dQuote {
  quoteId: string;
  credits: number;
  balance: number | null;
  maxCredits: number;
}
export interface Hi3dTask {
  state: "running" | "done" | "failed";
  progress: number | null;
  nextPollSec: number;
  message: string | null;
}

export const hi3d = {
  status: () => json<Hi3dStatus>("status"),
  connect: () => json<{ url: string }>("connect", { method: "POST" }),
  disconnect: () => json<{ ok: true }>("disconnect", { method: "POST" }),
  quote: (image: string, mime: string) => json<Hi3dQuote>("quote", { method: "POST", body: { image, mime } }),
  generate: (quoteId: string) => json<{ taskId: string; credits: number }>("generate", { method: "POST", body: { quoteId } }),
  task: (taskId: string) => json<Hi3dTask>(`task/${encodeURIComponent(taskId)}`),
  model: async (taskId: string) => (await call(`task/${encodeURIComponent(taskId)}/model`)).blob(),
};

/* ───────── models being made, per item ───────── */

export interface PendingModel {
  taskId: string;
  credits: number;
  startedAt: number;
}

function readPending(): Record<string, PendingModel> {
  try {
    return JSON.parse(localStorage.getItem(PENDING) ?? "{}") as Record<string, PendingModel>;
  } catch {
    return {};
  }
}

export const pendingFor = (itemId: string): PendingModel | null => readPending()[itemId] ?? null;

export function setPending(itemId: string, p: PendingModel | null) {
  const all = readPending();
  if (p) all[itemId] = p;
  else delete all[itemId];
  localStorage.setItem(PENDING, JSON.stringify(all));
}

/* ───────── the photo Hi3D works from ───────── */

const OK_TYPES = ["image/png", "image/jpeg", "image/webp"];

function readAsDataUrl(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });
}

/** A photo as Hi3D's upload wants it: base64 and its type. Takes a data URL, an app path or a picked file. */
export async function photoForHi3d(photo: string | Blob): Promise<{ image: string; mime: string }> {
  let blob: Blob;
  if (typeof photo === "string") {
    const r = await fetch(photo);
    if (!r.ok) throw new Hi3dCallError("Could not read the item's photo.", "photo");
    blob = await r.blob();
  } else blob = photo;
  if (!OK_TYPES.includes(blob.type)) throw new Hi3dCallError("Hi3D takes PNG, JPG or WebP photos.", "photo");
  const url = await readAsDataUrl(blob);
  return { image: url.slice(url.indexOf(",") + 1), mime: blob.type };
}
