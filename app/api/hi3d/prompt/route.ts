import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { cleanPrompt, hi3dPromptSystem, promptUserContent, readPromptRequest } from "@/lib/hi3d/prompt";
import { fail, guardedUser, noStore } from "@/lib/hi3d/http";
import { CLAUDE_OFF, DAILY_LIMIT_MESSAGE, claudeFail, claudeOn, claudeSettings, sameSite, takeDailyRead, textOf } from "@/lib/server/claude";
import { visionCost } from "@/lib/vision-scene";

/**
 * POST { kind: "venue" | "item", references: [{ image, mime }] (1 to 4: front, back, left, right), name?, facts? }:
 * Claude reads the pictures and writes the description that goes to Hi3D with them (lib/hi3d/prompt). Free on Hi3D;
 * one Claude call on the server's key, counted against VISION_DAILY_LIMIT. Signed-in planners only, like the other
 * Hi3D routes, since it is only used on the way to a Hi3D price.
 */

export const maxDuration = 120;

export async function POST(req: Request) {
  // a paid call on the server's Anthropic key: signed-in planners only
  return guardedUser(req, async () => {
    if (!claudeOn()) return fail(503, "claude_off", CLAUDE_OFF);
    if (!sameSite(req)) return fail(403, "origin", "Use this from the StarSight page.");
    const read = readPromptRequest(await req.json().catch(() => null));
    if (!read.ok) return fail(400, "bad_request", read.error);
    if (!(await takeDailyRead())) return fail(429, "daily_limit", DAILY_LIMIT_MESSAGE);
    const { model, effort, fallbacks } = claudeSettings();
    try {
      const message = await new Anthropic().beta.messages.create({
        model,
        max_tokens: 4000,
        ...fallbacks,
        output_config: { effort },
        system: hi3dPromptSystem(read.req.kind),
        messages: [{ role: "user", content: promptUserContent(read.req) }],
      });
      if (message.stop_reason === "refusal") return fail(422, "refused", "The AI declined to describe these pictures.");
      const prompt = cleanPrompt(textOf(message));
      if (prompt.length < 20) return fail(502, "bad_reply", "The AI answered without a description.");
      const usage = { input: message.usage.input_tokens, output: message.usage.output_tokens };
      return NextResponse.json({ prompt, model: message.model, usage, costUsd: visionCost(model, usage) }, { headers: noStore });
    } catch (e) {
      return claudeFail(e, "hi3d prompt");
    }
  });
}
