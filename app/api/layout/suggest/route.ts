import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth/guards";
import { LayoutOptionsSchema, SUGGEST_LIMITS, SUGGEST_SYSTEM, checkOptions, readSuggestRequest, suggestUserText } from "@/lib/layout-suggest";
import { CLAUDE_OFF, DAILY_LIMIT_MESSAGE, claudeFail, claudeOn, claudeSettings, fail, noStore, sameSite, takeDailyRead, textOf } from "@/lib/server/claude";
import { visionCost } from "@/lib/vision-scene";

/**
 * POST { brief, area, blocked, catalogue, previousTitles? }: three layout options from the planner's catalogue for one
 * area, each checked by code (lib/layout-suggest) before it is returned. Text only; same key, model and daily limit as
 * the venue reads (lib/server/claude). Free for the planner: no credits.
 */

export const maxDuration = 120;

export async function POST(req: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  if (!claudeOn()) return fail(503, "off", CLAUDE_OFF);
  if (!sameSite(req)) return fail(403, "origin", "Use this from the StarSight page.");
  if (Number(req.headers.get("content-length") ?? 0) > SUGGEST_LIMITS.maxChars) return fail(413, "too_large", "The catalogue is too large to send at once.");
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const read = readSuggestRequest(body);
  if (!read.ok) return fail(400, "bad_request", read.error);
  const previousTitles = (Array.isArray(body?.previousTitles) ? body.previousTitles : []).slice(0, 6).filter((t): t is string => typeof t === "string").map((t) => t.slice(0, 40));
  if (!(await takeDailyRead())) return fail(429, "daily_limit", DAILY_LIMIT_MESSAGE);

  const { model, fallbacks } = claudeSettings();
  // a layout is a quick judgement over a short list: low effort keeps the wait near 10 to 20 seconds
  const effort = process.env.LAYOUT_EFFORT === "medium" || process.env.LAYOUT_EFFORT === "high" ? process.env.LAYOUT_EFFORT : "low";
  try {
    const message = await new Anthropic().beta.messages.create({
      model,
      max_tokens: 6000,
      ...fallbacks,
      output_config: { effort, format: betaZodOutputFormat(LayoutOptionsSchema) },
      system: SUGGEST_SYSTEM,
      messages: [{ role: "user", content: suggestUserText(read.req, previousTitles) }],
    });
    if (message.stop_reason === "refusal") return fail(422, "refused", "The AI declined this request. Change the note and try again.");
    if (message.stop_reason === "max_tokens") return fail(502, "too_long", "The answer ran out of room before it was complete. Try again.");
    let json: unknown = null;
    try {
      json = JSON.parse(textOf(message));
    } catch {
      json = null;
    }
    const parsed = LayoutOptionsSchema.safeParse(json);
    if (!parsed.success) return fail(502, "bad_reply", "The AI's answer could not be read as layouts. Try again.");
    const options = checkOptions(parsed.data, read.req).filter((o) => o.items.length > 0);
    if (!options.length) return fail(422, "empty", "None of the suggested items passed the checks. Tick more prop types or raise the budget.");
    const usage = { input: message.usage.input_tokens, output: message.usage.output_tokens };
    const costUsd = visionCost(model, usage);
    console.info("layout suggest", model, usage, costUsd);
    return NextResponse.json({ options, costUsd }, { headers: noStore });
  } catch (e) {
    return claudeFail(e, "layout suggest");
  }
}
