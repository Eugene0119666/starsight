import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth/guards";
import { CLAUDE_OFF, DAILY_LIMIT_MESSAGE, claudeFail, claudeOn, claudeSettings, fail, noStore, sameSite, takeDailyRead, textOf } from "@/lib/server/claude";
import { PIECES_MAX_CHARS, PIECES_SYSTEM, VenuePiecesSchema, checkPieces, readPiecesPrevious } from "@/lib/vision-pieces";
import { VISION_LIMITS, readVisionRequest, visionCost, visionUserContent } from "@/lib/vision-scene";

/**
 * POST { photos: [{ direction, mediaType, data }] (1 to 4), sizes: { widthCm, depthCm, heightCm }, notes?, previous? +
 * change? }: Claude reads the photos and answers which coded pieces the venue has, with their sizes and colours
 * (lib/vision-pieces); with previous and change it revises that answer. The browser draws it with the kit's code.
 * Same key, model, effort and daily limit as the simple-shapes read (lib/server/claude).
 */

// a read takes about 15 to 60 seconds
export const maxDuration = 300;

export async function POST(req: Request) {
  // a paid call on the server's Anthropic key: signed-in planners only
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  if (!claudeOn()) return fail(503, "off", CLAUDE_OFF);
  if (!sameSite(req)) return fail(403, "origin", "Use Claude vision from the StarSight page.");
  if (Number(req.headers.get("content-length") ?? 0) > VISION_LIMITS.maxPhotos * VISION_LIMITS.maxPhotoChars + PIECES_MAX_CHARS + 8000) return fail(413, "too_large", "The photos are too large together.");
  const read = readVisionRequest(await req.json().catch(() => null), readPiecesPrevious);
  if (!read.ok) return fail(400, "bad_request", read.error);
  if (!(await takeDailyRead())) return fail(429, "daily_limit", DAILY_LIMIT_MESSAGE);

  const { model, effort, fallbacks } = claudeSettings();
  try {
    // create, not parse: parse throws on the cut-off or empty text of a refusal before stop_reason can be read.
    const message = await new Anthropic().beta.messages.create({
      model,
      max_tokens: 8000,
      ...fallbacks,
      output_config: { effort, format: betaZodOutputFormat(VenuePiecesSchema) },
      system: PIECES_SYSTEM,
      messages: [{ role: "user", content: visionUserContent(read.req) }],
    });
    if (message.stop_reason === "refusal") return fail(422, "refused", "Claude declined to read these photos. Try other photos of the venue.");
    if (message.stop_reason === "max_tokens") return fail(502, "too_long", "The answer ran out of room before it was complete. Try again.");
    let json: unknown = null;
    try {
      json = JSON.parse(textOf(message));
    } catch {
      json = null;
    }
    if (!VenuePiecesSchema.safeParse(json).success) return fail(502, "bad_reply", "Claude's answer could not be read as a venue.");
    const checked = checkPieces(json);
    if (!checked.ok) return fail(502, "bad_reply", checked.error);
    const usage = { input: message.usage.input_tokens, output: message.usage.output_tokens };
    return NextResponse.json({ pieces: checked.pieces, model: message.model, usage, costUsd: visionCost(model, usage) }, { headers: noStore });
  } catch (e) {
    return claudeFail(e, "vision pieces");
  }
}
