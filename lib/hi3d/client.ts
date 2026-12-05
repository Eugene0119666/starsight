"use client";

/**
 * Browser client for `/api/hi3d/*` and `/api/credits/me`.
 * Authenticates solely through the HttpOnly server session cookie — no shared browser key is ever stored or sent.
 */

import type { CreditLedgerEntry, CreditSummary, Hi3dJobRecord } from "../auth/types";
import { shrinkImage } from "../image";
import { MAX_REFERENCES_BASE64, type Reference } from "./core";

// Scrub any leftover legacy shared key from older versions of this app
if (typeof window !== "undefined") {
  try {
    window.localStorage.removeItem("protodrop:hi3d-key");
  } catch {
    /* ignore */
  }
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
  const r = await fetch(path, {
    method: init?.method ?? "GET",
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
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

export interface Hi3dPlannerStatus {
  connected: boolean;
  maxCredits: number;
  userCredits: CreditSummary;
}

export interface Hi3dAdminStatus {
  connected: boolean;
  connectedAt: number | null;
  connectedBy: string | null;
  balance: number | null;
  maxCredits: number;
  encryptionMode: string;
  needsReconnect: boolean;
  privateStorage: "private_blob" | "postgres" | "local";
}

export interface Hi3dQuote {
  quoteId: string;
  credits: number;
  maxCredits: number;
  expiresAt: number;
  userCredits: CreditSummary;
}

export interface Hi3dGenerateResult {
  jobId: string;
  taskId: string;
  credits: number;
  creditState: Hi3dJobRecord["creditState"];
  userCredits: CreditSummary;
  idempotent: boolean;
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
  refunded: boolean;
  jobId: string;
  creditState: Hi3dJobRecord["creditState"];
  userCredits: CreditSummary;
}

export const hi3d = {
  /** Planner-safe status: Hi3D availability + this user's own StarSight credits (never provider balance). */
  status: () => json<Hi3dPlannerStatus>("/api/hi3d/status"),
  /** Admin-only status: includes Hi3D provider account balance and encryption/storage details. */
  adminStatus: () => json<Hi3dAdminStatus>("/api/admin/hi3d/status"),
  /** Admin-only: start Hi3D MCP OAuth bound to the signed-in admin. */
  connect: () => json<{ url: string }>("/api/hi3d/connect", { method: "POST" }),
  /** Admin-only: disconnect Hi3D MCP OAuth. */
  disconnect: () => json<{ ok: true }>("/api/hi3d/disconnect", { method: "POST" }),
  /** Live quote from Hi3D (free), bound to the signed-in planner. */
  quote: (references: Reference[], prompt: string, item?: { itemId?: string; itemName?: string }) =>
    json<Hi3dQuote>("/api/hi3d/quote", { method: "POST", body: { references, prompt, itemId: item?.itemId, itemName: item?.itemName } }),
  /** Claude reads the pictures and writes the description sent to Hi3D with them. Free on Hi3D, a small Claude cost. */
  prompt: (body: { kind: "venue" | "item"; references: Reference[]; name: string; facts: string }) =>
    json<Hi3dWrittenPrompt>("/api/hi3d/prompt", { method: "POST", body }),
  /** Confirm and reserve internal StarSight credits before submitting the quoted Hi3D job. */
  generate: (quoteId: string) =>
    json<Hi3dGenerateResult>("/api/hi3d/generate", { method: "POST", body: { quoteId, confirmed: true } }),
  /** Poll task progress for a job owned by the signed-in user. */
  task: (taskId: string) => json<Hi3dTask>(`/api/hi3d/task/${encodeURIComponent(taskId)}`),
  /** Download the private shrunk GLB model for a job owned by the signed-in user. */
  model: async (taskId: string) => {
    const r = await call(`/api/hi3d/task/${encodeURIComponent(taskId)}/model`);
    return r.blob();
  },
  /** Signed-in user's own generation jobs (allows resuming on another device). */
  myJobs: () => json<{ jobs: Hi3dJobRecord[] }>("/api/hi3d/jobs"),
  /** Signed-in user's own credit balance, generation jobs, and ledger history. */
  myCredits: () => json<{ credits: CreditSummary; jobs: Hi3dJobRecord[]; ledger: CreditLedgerEntry[] }>("/api/credits/me"),
};

/* ───────── the pictures Hi3D works from ───────── */

const OK_TYPES = ["image/png", "image/jpeg", "image/webp"];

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
