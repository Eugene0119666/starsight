import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { kvGet, kvSet } from "@/lib/server/kv";
import { DEFAULT_VISION_MODEL } from "@/lib/vision-scene";

/**
 * Shared by the routes that call Claude (app/api/vision/scene, app/api/hi3d/prompt): the model and effort from the
 * environment, the daily cap, and Claude's errors as plain JSON answers. The key never leaves the server.
 */

export const noStore = { "Cache-Control": "no-store" };
export const fail = (status: number, error: string, message: string) => NextResponse.json({ error, message }, { status, headers: noStore });

export const claudeOn = () => Boolean(process.env.ANTHROPIC_API_KEY);
export const CLAUDE_OFF = "AI reading is switched off on this server. Ask the site admin to turn it on.";

type Effort = "low" | "medium" | "high" | "xhigh" | "max";
const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max"];

/** VISION_MODEL (Sonnet 5.5 by default) and VISION_EFFORT (medium). */
export function claudeSettings() {
  const model = process.env.VISION_MODEL || DEFAULT_VISION_MODEL;
  const effort = EFFORTS.find((e) => e === process.env.VISION_EFFORT) ?? "medium";
  return { model, effort, fallbacks: fallbacksFor(model) };
}

/**
 * The venue read from photos (Detailed pieces): Opus 5.5 at extra-high effort by default, as Eugene asked on 6 Dec,
 * since it has to see the whole room and its décor. PIECES_MODEL and PIECES_EFFORT override it.
 */
export function piecesSettings() {
  const model = process.env.PIECES_MODEL || "claude-opus-5-5";
  const effort = EFFORTS.find((e) => e === process.env.PIECES_EFFORT) ?? "xhigh";
  return { model, effort, fallbacks: fallbacksFor(model) };
}

/** Models with server-side refusal fallback ("default" routes by refusal category); Haiku 5.5 has none. */
const HAS_FALLBACK = /^claude-(opus-5-5|sonnet-5-5|fable-5-[12])$/;
const fallbacksFor = (model: string) => (HAS_FALLBACK.test(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {});

/** Same site only: the page that calls this must be served from this host. */
export function sameSite(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // same-origin fetches from older browsers, and server-side tests
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * Count today's Claude calls (UTC day) against VISION_DAILY_LIMIT (40). Shared across instances when the Neon
 * database is connected, else per instance.
 */
export async function takeDailyRead(): Promise<boolean> {
  const limit = Math.max(0, Number(process.env.VISION_DAILY_LIMIT ?? 40) || 0);
  const key = `vision-reads:${new Date().toISOString().slice(0, 10)}`;
  const used = Number((await kvGet(key)) ?? 0) || 0;
  if (used >= limit) return false;
  await kvSet(key, String(used + 1));
  return true;
}
export const DAILY_LIMIT_MESSAGE = "Today's AI reads are used up on this server. Try again tomorrow.";

/** The text of a reply, all text blocks joined. */
export const textOf = (message: { content: { type: string; text?: string }[] }) => message.content.flatMap((b) => (b.type === "text" && b.text ? [b.text] : [])).join("");

/** Claude's errors for the planner. Anything else is logged and answered as a server error. */
export function claudeFail(e: unknown, where: string): Response {
  // the planner gets a plain message; the exact cause goes to the server log for whoever runs the site
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
    console.error(where, "AI key or model access was refused", e.status, e.message);
    return fail(503, "key", "AI reading is not set up correctly on this server. Ask the site admin.");
  }
  if (e instanceof Anthropic.RateLimitError) return fail(429, "rate_limited", "The AI service is busy right now. Try again in a minute.");
  if (e instanceof Anthropic.BadRequestError) {
    console.error(where, "AI request refused", e.message);
    return fail(400, "bad_request", "The AI service could not take this request. Try other or smaller photos.");
  }
  if (e instanceof Anthropic.APIError) return fail(502, "upstream", `The AI service answered with an error (${e.status ?? "no status"}). Try again.`);
  console.error(where, e);
  return fail(500, "server", "Something went wrong on the server.");
}
