/**
 * Hi3D from our own server, with no Antigravity in between. Hi3D's MCP is a plain web endpoint with a standard
 * sign-in (OAuth 2.1 with PKCE, open client registration, refresh tokens), so the app is just another MCP client.
 * It spends the signed-in account's personal credits, as Antigravity does; there is no separate API bill.
 *
 * This file holds the pure parts (no network, no files) so they can be tested.
 */

export const HI3D_MCP_URL = "https://agent.hi3d.ai/mcp";
export const HI3D_ISSUER = "https://agent.hi3d.ai";
export const HI3D_SCOPES = ["account:read", "generation:create", "task:read"];

/** Settings for every model made from the app: v3.0 "quality" (the 45-credit tier), textured, private. */
export const GENERATION = { version: "v3.0", model_type: "quality", generation_type: "model_with_texture", pbr: true, license: "private" } as const;

/** Never confirm a quote above this many credits, whatever the UI sends. Override with HI3D_MAX_CREDITS. */
export const DEFAULT_MAX_CREDITS = 60;

export const base64url = (b: Uint8Array) => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/**
 * The JSON-RPC reply with this id, from either reply style of MCP's HTTP transport: one JSON body, or a stream of
 * server-sent events with the reply in a `data:` line.
 */
export function readRpcReply(contentType: string, body: string, id: number): RpcReply | null {
  const pick = (x: unknown): RpcReply | null => {
    if (Array.isArray(x)) return x.map(pick).find(Boolean) ?? null;
    return x && typeof x === "object" && (x as RpcReply).id === id ? (x as RpcReply) : null;
  };
  if (!contentType.includes("text/event-stream")) {
    try {
      return pick(JSON.parse(body));
    } catch {
      return null;
    }
  }
  for (const event of body.split(/\r?\n\r?\n/)) {
    const data = event
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trimStart())
      .join("\n");
    if (!data) continue;
    try {
      const r = pick(JSON.parse(data));
      if (r) return r;
    } catch {
      /* not JSON: skip */
    }
  }
  return null;
}

export interface RpcReply {
  jsonrpc: "2.0";
  id: number;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export class Hi3dError extends Error {
  constructor(
    message: string,
    readonly code:
      | "not_connected"
      | "auth"
      | "tool"
      | "network"
      | "over_cap"
      | "bad_reply"
      | "ambiguous"
      | "in_progress"
      | "forbidden"
      | "not_found" = "tool",
  ) {
    super(message);
  }
}

/** What a tool returned: its structured content if any, else its text, parsed as JSON when it is JSON. */
export function toolOutput(result: unknown): unknown {
  const r = result as { content?: { type: string; text?: string }[]; structuredContent?: unknown; isError?: boolean } | undefined;
  const text = (r?.content ?? [])
    .filter((c) => c.type === "text" && typeof c.text === "string")
    .map((c) => c.text)
    .join("\n");
  if (r?.isError) throw new Hi3dError(text || "The 3D generator refused the request.", "tool");
  if (r?.structuredContent !== undefined) return r.structuredContent;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** The first value under any of these keys, searched depth first (Hi3D's replies nest their fields). */
export function findField(x: unknown, keys: string[], depth = 0): unknown {
  if (!x || typeof x !== "object" || depth > 6) return undefined;
  for (const k of keys) if (k in x && (x as Record<string, unknown>)[k] != null) return (x as Record<string, unknown>)[k];
  for (const v of Object.values(x)) {
    const f = findField(v, keys, depth + 1);
    if (f !== undefined) return f;
  }
  return undefined;
}

/** Every https link to a GLB file anywhere in a reply. */
export function glbLinks(x: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 8) return out;
  if (typeof x === "string") {
    if (/^https:\/\/\S+$/.test(x) && /\.glb(\?|$)/i.test(x)) out.push(x);
  } else if (Array.isArray(x)) x.forEach((v) => glbLinks(v, out, depth + 1));
  else if (x && typeof x === "object") Object.values(x).forEach((v) => glbLinks(v, out, depth + 1));
  return out;
}

/** A number, or a number written as text such as "1,095" or "100%". */
const num = (v: unknown) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const t = v.replace(/[,%\s]/g, "");
  return t !== "" && Number.isFinite(Number(t)) ? Number(t) : null;
};

/** The first of these keys, in order, whose value anywhere in the reply is a number. Earlier keys win at any depth. */
const firstNumber = (x: unknown, keys: string[]) => {
  for (const k of keys) {
    const n = num(findField(x, [k]));
    if (n !== null) return n;
  }
  return null;
};

/** The quote id and its price in credits, from a quote reply. */
export function readQuote(x: unknown): { quoteId: string; credits: number } {
  const quoteId = findField(x, ["quote_id", "quoteId"]);
  // Hi3D sends the price as estimated_points, next to available_points (the balance), so the balance key is never read here.
  const credits = firstNumber(x, ["estimated_points", "credits", "total_credits", "estimated_credits", "cost", "price"]);
  if (typeof quoteId !== "string" || credits === null) throw new Hi3dError("The price came back in a shape the app does not know.", "bad_reply");
  return { quoteId, credits };
}

export type TaskState = "running" | "done" | "failed";

/** A task's state from a get_task reply, including whether the provider explicitly confirmed a refund/uncharged failure. */
export function readTask(x: unknown): {
  state: TaskState;
  progress: number | null;
  nextPollSec: number;
  message: string | null;
  refunded: boolean;
} {
  const raw = String(findField(x, ["status", "state", "task_status"]) ?? "").toLowerCase();
  const state: TaskState = /succe|complete|finish|done|success/.test(raw) ? "done" : /fail|error|cancel|reject|expire/.test(raw) ? "failed" : "running";
  const p = num(findField(x, ["progress", "percent"]));
  const next = num(findField(x, ["next_poll_after", "next_poll_after_seconds", "retry_after"]));
  const msg = findField(x, ["error", "message", "reason"]);
  const refundFlag = findField(x, ["refunded", "credits_refunded", "points_refunded"]);
  const billing = String(findField(x, ["billing_status", "charge_status"]) ?? "").toLowerCase();
  const charged = findField(x, ["charged"]);
  const refunded =
    refundFlag === true ||
    (typeof refundFlag === "number" && refundFlag > 0) ||
    charged === false ||
    /refund|uncharged|void/.test(billing);
  return {
    state,
    progress: p === null ? null : p <= 1 && p > 0 ? Math.round(p * 100) : Math.round(p),
    nextPollSec: Math.min(60, Math.max(3, next ?? 10)),
    message: typeof msg === "string" ? msg : null,
    refunded,
  };
}

/** Credits left on the account, from a get_balance reply (Hi3D calls them available_points). */
export const readBalance = (x: unknown) => firstNumber(x, ["available_points", "balance", "available_credits", "credits", "points", "available"]);

/* ───────── what the app sends for a price ───────── */

/** Up to four views of the item (front, back, left, right), as in Jinyang's editor. */
export const MAX_REFERENCES = 4;
export const REFERENCE_VIEWS = ["Front", "Back", "Left", "Right"] as const;
export const MAX_PROMPT = 1000;
/** All images together, in base64: about 3 MB of pictures, under Vercel's 4.5 MB request limit. */
export const MAX_REFERENCES_BASE64 = 4_000_000;
const MIMES = ["image/png", "image/jpeg", "image/webp"];

export interface Reference {
  image: string;
  mime: string;
}

/**
 * Check a price request: { references: [{ image, mime }], prompt? }, or the older { image, mime } with one photo.
 * Returns the references and the trimmed prompt, or a message for the planner.
 */
export function readQuoteRequest(body: unknown): { references: Reference[]; prompt: string } | { error: string } {
  const b = (body ?? {}) as { references?: unknown; image?: unknown; mime?: unknown; prompt?: unknown };
  const list: unknown[] = Array.isArray(b.references) ? b.references : b.image !== undefined ? [{ image: b.image, mime: b.mime }] : [];
  if (list.length < 1 || list.length > MAX_REFERENCES) return { error: `Send 1 to ${MAX_REFERENCES} pictures of the item.` };
  const references: Reference[] = [];
  let total = 0;
  for (const r of list) {
    const { image, mime } = (r ?? {}) as { image?: unknown; mime?: unknown };
    if (typeof image !== "string" || !image || !/^[A-Za-z0-9+/=]+$/.test(image)) return { error: "Send each picture as base64." };
    if (typeof mime !== "string" || !MIMES.includes(mime)) return { error: "Pictures must be PNG, JPG or WebP." };
    total += image.length;
    references.push({ image, mime });
  }
  if (total > MAX_REFERENCES_BASE64) return { error: "The pictures are too large together. Use fewer or smaller ones." };
  const prompt = typeof b.prompt === "string" ? b.prompt.trim() : "";
  if (prompt.length > MAX_PROMPT) return { error: `Keep the description under ${MAX_PROMPT} characters.` };
  return { references, prompt };
}

/**
 * A starting description for an event décor prop, filled in from the item (Jinyang's décor preset, in English).
 * Hi3D reads it with the pictures; the planner can change it before getting the price.
 */
export function decorPrompt(item: { name: string; category: string; widthCm: number; depthCm: number; heightCm: number; colours: string[] }): string {
  const m = (cm: number) => +(cm / 100).toFixed(2);
  const kind = item.category.trim().toLowerCase() || "décor";
  const colours = item.colours.length ? ` Colours close to ${item.colours.slice(0, 3).join(", ")}.` : "";
  return (
    `A standalone ${kind} prop for a wedding or event setup: ${item.name.trim()}. ` +
    `Take its structure from the pictures and rebuild the supports, outline and materials from every view, including the back. ` +
    `Real size about ${m(item.widthCm)} × ${m(item.depthCm)} × ${m(item.heightCm)} m (width × depth × height).${colours} ` +
    `Flat base so it stands on the venue floor. One textured GLB, the prop only, no background or floor.`
  ).slice(0, MAX_PROMPT);
}

export const TASK_ID_RE = /^[A-Za-z0-9_-]{6,80}$/;
export const QUOTE_ID_RE = /^[A-Za-z0-9_.:-]{4,120}$/;

/** Shortest admin key the server accepts, so it cannot be guessed. */
export const ADMIN_KEY_MIN = 16;

/**
 * Who may use the connection. Spending credits must not be open to anyone who can reach the app, and a Host header
 * proves nothing (anyone on the same Wi-Fi can send "Host: localhost"), so every copy needs HI3D_ADMIN_KEY: requests
 * must carry it. Without a long enough key, Hi3D is off.
 */
export function mayUse(adminKey: string | undefined, sentKey: string | null): boolean {
  if (!adminKey || adminKey.length < ADMIN_KEY_MIN || !sentKey) return false;
  return timingSafeEqualStr(sentKey, adminKey);
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
