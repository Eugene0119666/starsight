import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth/guards";
import { CLAUDE_OFF, DAILY_LIMIT_MESSAGE, claudeFail, claudeOn, claudeSettings, fail, noStore, sameSite, takeDailyRead, textOf } from "@/lib/server/claude";
import { ScenePlanSchema, VISION_LIMITS, VISION_SYSTEM, checkPlan, readVisionRequest, visionCost, visionUserContent } from "@/lib/vision-scene";

/**
 * POST { photos: [{ direction, mediaType, data }] (1 to 4: front, rear, left, right), sizes: { widthCm, depthCm,
 * heightCm }, notes?, previous? + change? }: Claude reads the photos and answers with the venue as simple parts
 * (lib/vision-scene); with previous and change it revises that plan instead. The browser builds the GLB. Needs
 * ANTHROPIC_API_KEY on the server; VISION_MODEL, VISION_EFFORT and VISION_DAILY_LIMIT tune it (lib/server/claude).
 */

// a read takes about half a minute to two minutes; Vercel Hobby allows up to 300 s with fluid compute
export const maxDuration = 300;

export async function POST(req: Request) {
  // a paid call on the server's Anthropic key: signed-in planners only
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  if (!claudeOn()) return fail(503, "off", CLAUDE_OFF);
  if (!sameSite(req)) return fail(403, "origin", "Use Claude vision from the StarSight page.");
  if (Number(req.headers.get("content-length") ?? 0) > VISION_LIMITS.maxPhotos * VISION_LIMITS.maxPhotoChars + VISION_LIMITS.maxPlanChars + 8000) return fail(413, "too_large", "The photos are too large together.");
  const read = readVisionRequest(await req.json().catch(() => null));
  if (!read.ok) return fail(400, "bad_request", read.error);
  if (!(await takeDailyRead())) return fail(429, "daily_limit", DAILY_LIMIT_MESSAGE);

  const { model, effort, fallbacks } = claudeSettings();
  try {
    // create, not parse: parse throws on the cut-off or empty text of a refusal before stop_reason can be read.
    const message = await new Anthropic().beta.messages.create({
      model,
      max_tokens: 16000,
      ...fallbacks,
      output_config: { effort, format: betaZodOutputFormat(ScenePlanSchema) },
      system: VISION_SYSTEM,
      messages: [{ role: "user", content: visionUserContent(read.req) }],
    });
    if (message.stop_reason === "refusal") return fail(422, "refused", "Claude declined to read these photos. Try other photos of the venue.");
    if (message.stop_reason === "max_tokens") return fail(502, "too_long", "The answer ran out of room before it was complete. Try fewer photos or a simpler venue.");
    let json: unknown = null;
    try {
      json = JSON.parse(textOf(message));
    } catch {
      json = null;
    }
    const plan = ScenePlanSchema.safeParse(json);
    if (!plan.success) return fail(502, "bad_reply", "Claude's answer could not be read as a venue.");
    const checked = checkPlan(plan.data);
    if (!checked.ok) return fail(502, "bad_reply", checked.error);
    if (checked.dropped.length) console.warn("vision: left out", checked.dropped.join("; "));
    const usage = { input: message.usage.input_tokens, output: message.usage.output_tokens };
    return NextResponse.json({ plan: checked.plan, dropped: checked.dropped.length, model: message.model, usage, costUsd: visionCost(model, usage) }, { headers: noStore });
  } catch (e) {
    return claudeFail(e, "vision");
  }
}
