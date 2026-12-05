"use client";

/**
 * The browser side of the Hi3D connection: calls to /api/hi3d with the admin key this browser was given, and the
 * models still being made, kept so a reload does not lose a model that has already cost credits.
 */

import { shrinkImage } from "../image";
import { MAX_REFERENCES_BASE64, type Reference } from "./core";

const KEY = "protodrop:hi3d-key";
const PENDING = "protodrop:hi3d-pending";
const KEY_SAVED = "protodrop:studio-key";

/** The studio key: it unlocks Hi3D and the studio library. Saving it tells every card on the page to check again. */
export const savedKey = () => (typeof localStorage === "undefined" ? "" : (localStorage.getItem(KEY) ?? ""));
export function saveKey(k: string) {
  if (k.trim()) localStorage.setItem(KEY, k.trim());
  else localStorage.removeItem(KEY);
  window.dispatchEvent(new Event(KEY_SAVED));
}
export function onKeySaved(f: () => void): () => void {
  window.addEventListener(KEY_SAVED, f);
  return () => window.removeEventListener(KEY_SAVED, f);
}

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
/** The description Claude wrote from the pictures, and what writing it cost on the server's Anthropic key. */
export interface Hi3dWrittenPrompt {
  prompt: string;
  model: string;
  usage: { input: number; output: number };
  costUsd: number | null;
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
  /** The price for a model from 1 to 4 pictures (front, back, left, right) and an optional description. Free. */
  quote: (references: Reference[], prompt: string) => json<Hi3dQuote>("quote", { method: "POST", body: { references, prompt } }),
  /** Claude reads the pictures and writes the description sent to Hi3D with them. Free on Hi3D, a small Claude cost. */
  prompt: (body: { kind: "venue" | "item"; references: Reference[]; name: string; facts: string }) => json<Hi3dWrittenPrompt>("prompt", { method: "POST", body }),
  generate: (quoteId: string) => json<{ taskId: string; credits: number }>("generate", { method: "POST", body: { quoteId } }),
  task: (taskId: string) => json<Hi3dTask>(`task/${encodeURIComponent(taskId)}`),
  /** The finished model: sent by the server, or (on Vercel) fetched from the Blob URL it gives. */
  model: async (taskId: string) => {
    const r = await call(`task/${encodeURIComponent(taskId)}/model`);
    if (!r.headers.get("content-type")?.includes("application/json")) return r.blob();
    const { url } = (await r.json()) as { url: string };
    const b = await fetch(url).catch(() => null);
    if (!b?.ok) throw new Hi3dCallError("Could not download the finished model.", "network");
    return b.blob();
  },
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

/* ───────── the pictures Hi3D works from ───────── */

const OK_TYPES = ["image/png", "image/jpeg", "image/webp"];

/**
 * Pictures as Hi3D's upload wants them: base64 and their type. Takes data URLs, app paths or picked files. Each is
 * made a JPEG of at most 2048 px (one picture) or 1280 px (several), and smaller again if they are still too large
 * together for Vercel's 4.5 MB request limit.
 */
export async function referencesForHi3d(pictures: (string | Blob)[]): Promise<Reference[]> {
  const blobs = await Promise.all(
    pictures.map(async (p) => {
      if (typeof p !== "string") return p;
      const r = await fetch(p);
      if (!r.ok) throw new Hi3dCallError("Could not read one of the pictures.", "photo");
      return r.blob();
    }),
  );
  if (blobs.some((b) => !OK_TYPES.includes(b.type))) throw new Hi3dCallError("Hi3D takes PNG, JPG or WebP pictures.", "photo");
  for (const [px, q] of [blobs.length > 1 ? [1280, 0.86] : [2048, 0.9], [960, 0.8], [720, 0.75]] as const) {
    const urls = await Promise.all(blobs.map((b) => shrinkImage(b, px, q)));
    const refs = urls.map((u) => ({ image: u.slice(u.indexOf(",") + 1), mime: u.slice(5, u.indexOf(";")) }));
    if (refs.reduce((n, r) => n + r.image.length, 0) <= MAX_REFERENCES_BASE64 - 50_000) return refs;
  }
  throw new Hi3dCallError("The pictures are too large together. Use fewer of them.", "photo");
}
