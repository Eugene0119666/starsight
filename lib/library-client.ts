"use client";

import type { Template, TemplateSummary } from "./library";

/**
 * Browser client for owner-scoped event templates (`/api/library` and `/api/library/templates/[id]`).
 * Authenticates via the HttpOnly server session cookie — no shared studio key is ever stored or sent.
 */

export interface LibraryList {
  mode: "cloud" | "local";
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

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const extraHeaders = (init.headers as Record<string, string> | undefined) ?? {};
  const headers: Record<string, string> = {
    ...(typeof init.body === "string" ? { "Content-Type": "application/json" } : {}),
    ...extraHeaders,
  };
  const r = await fetch(`/api/library${path}`, { cache: "no-store", ...init, headers }).catch(() => {
    throw new LibraryError("Could not reach the app server.", "network");
  });
  if (r.ok) return r;
  const b = (await r.json().catch(() => null)) as { error?: string; message?: string } | null;
  throw new LibraryError(b?.message ?? `The server answered ${r.status}.`, b?.error ?? "server");
}

export const library = {
  list: async () => (await call("")).json() as Promise<LibraryList>,
  template: async (id: string) => (await call(`/templates/${encodeURIComponent(id)}`)).json() as Promise<Template>,
  saveTemplate: (t: Template) => call(`/templates/${encodeURIComponent(t.id)}`, { method: "PUT", body: JSON.stringify(t) }),
  removeTemplate: (id: string) => call(`/templates/${encodeURIComponent(id)}`, { method: "DELETE" }),
};
