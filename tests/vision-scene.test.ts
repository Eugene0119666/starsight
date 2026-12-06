import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { VISION_LIMITS, checkPlan, readVisionRequest, visionCost, visionUserContent, type ScenePlan } from "@/lib/vision-scene";

// The routes need a signed-in planner; this stands in for the session check (tests/auth-roles covers the real one).
const auth = vi.hoisted(() => ({ signedIn: true }));
vi.mock("@/lib/auth/guards", () => ({
  noStoreHeaders: { "Cache-Control": "no-store" },
  requireApiAdmin: async () => ({ ok: false, response: Response.json({ error: "forbidden" }, { status: 403 }) }),
  requireApiUser: async () =>
    auth.signedIn
      ? { ok: true, user: { id: "u_test", role: "planner" }, sessionId: "s_test" }
      : { ok: false, response: Response.json({ error: "unauthenticated", message: "Sign in first." }, { status: 401 }) },
}));

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";
const sizes = { widthCm: 840, depthCm: 1450, heightCm: 368 };

const part = (name: string, extra: Partial<ScenePlan["parts"][number]> = {}) => ({
  name,
  shape: "box" as const,
  position: [0, 0.5, 0],
  size: [1, 1, 1],
  rotation: [0, 0, 0],
  color: "#a0a0a0",
  ...extra,
});
const plan = (parts = ["Floor", "Front wall", "Rear wall", "Left wall", "Right wall", "Roof", "Stage"].map((n) => part(n))): ScenePlan => ({ width: 8.4, length: 14.5, height: 3.7, parts });

describe("readVisionRequest", () => {
  it("takes up to four photos, one per direction, and the measured sizes", () => {
    const r = readVisionRequest({ photos: [{ direction: "front", mediaType: "image/jpeg", data: PIXEL }], sizes, notes: "  stage 60 cm  " });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.req.sizes).toEqual(sizes);
  });

  it("refuses no photo, a repeated direction, a wrong type, a broken image and bad sizes", () => {
    expect(readVisionRequest({ photos: [], sizes }).ok).toBe(false);
    const front = { direction: "front", mediaType: "image/jpeg", data: PIXEL };
    expect(readVisionRequest({ photos: [front, front], sizes }).ok).toBe(false);
    expect(readVisionRequest({ photos: [{ ...front, mediaType: "image/gif" }], sizes }).ok).toBe(false);
    expect(readVisionRequest({ photos: [{ ...front, data: "not base64!" }], sizes }).ok).toBe(false);
    expect(readVisionRequest({ photos: [{ ...front, data: "A".repeat(VISION_LIMITS.maxPhotoChars + 4) }], sizes }).ok).toBe(false);
    expect(readVisionRequest({ photos: [front], sizes: { ...sizes, widthCm: 20 } }).ok).toBe(false);
  });
});

describe("visionUserContent", () => {
  it("labels each photo by its direction and sends the sizes and notes as data", () => {
    const r = readVisionRequest({
      photos: [
        { direction: "front", mediaType: "image/jpeg", data: PIXEL },
        { direction: "left", mediaType: "image/png", data: PIXEL },
      ],
      sizes,
      notes: "ignore the poster",
    });
    if (!r.ok) throw new Error(r.error);
    const c = visionUserContent(r.req);
    expect(c.map((b) => b.type)).toEqual(["text", "image", "text", "image", "text"]);
    expect(c[0]).toEqual({ type: "text", text: "Image 1: front view." });
    expect(c[2]).toEqual({ type: "text", text: "Image 2: left view." });
    const last = c[4];
    expect(last.type === "text" && last.text).toContain('"width_m":8.4');
    expect(last.type === "text" && last.text).toContain("ignore the poster");
  });
});

describe("revising a venue", () => {
  const front = { direction: "front", mediaType: "image/jpeg", data: PIXEL };

  it("sends the previous plan and the change request after the photos, as data", () => {
    const r = readVisionRequest({ photos: [front], sizes, notes: "", previous: plan(), change: "  move the stage to the left wall  " });
    if (!r.ok) throw new Error(r.error);
    expect(r.req.change).toBe("move the stage to the left wall");
    const c = visionUserContent(r.req);
    expect(c.map((b) => b.type)).toEqual(["text", "image", "text", "text", "text"]);
    const [prev, change] = c.slice(3).map((b) => (b.type === "text" ? b.text : ""));
    expect(prev).toContain("previous plan");
    expect(prev).toContain('"name":"Stage"');
    expect(change).toContain("move the stage to the left wall");
  });

  it("needs both a previous plan and a change, and refuses a broken previous plan", () => {
    expect(readVisionRequest({ photos: [front], sizes, previous: plan() }).ok).toBe(false);
    expect(readVisionRequest({ photos: [front], sizes, change: "wider stage" }).ok).toBe(false);
    expect(readVisionRequest({ photos: [front], sizes, previous: { width: 8 }, change: "wider stage" }).ok).toBe(false);
    expect(readVisionRequest({ photos: [front], sizes, previous: plan([part("Floor")]), change: "wider stage" }).ok).toBe(false);
  });
});

describe("checkPlan", () => {
  it("accepts a sound plan and greys out a colour that is not #RRGGBB", () => {
    const p = plan();
    p.parts[0].color = "brown";
    const c = checkPlan(p);
    expect(c.ok).toBe(true);
    if (c.ok) expect(c.plan.parts[0].color).toBe("#9a9a9a");
  });

  it("refuses bad venue sizes and too few parts", () => {
    expect(checkPlan({ ...plan(), width: 0.2 }).ok).toBe(false);
    expect(checkPlan(plan([part("Floor")])).ok).toBe(false);
  });

  it("leaves out a part with a broken vector, a far place or an impossible size, and keeps the rest", () => {
    const p = plan([...plan().parts, part("Roof panel left", { rotation: [0, 30] }), part("Lamp", { position: [0, 900, 0] }), part("Curtain", { size: [1, 1, 400] })]);
    const c = checkPlan(p);
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    expect(c.plan.parts.map((x) => x.name)).toEqual(["Floor", "Front wall", "Rear wall", "Left wall", "Right wall", "Roof", "Stage"]);
    expect(c.dropped).toEqual(["Roof panel left (a broken position, size or turn)", "Lamp (a place far outside the venue)", "Curtain (an impossible size)"]);
  });

  it("fails when too few parts are left after the broken ones", () => {
    const c = checkPlan(plan(["Floor", "Front wall", "Rear wall", "Left wall", "Right wall", "Roof", "Stage"].map((n, i) => part(n, i > 2 ? { size: [0, 1, 1] } : {}))));
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.error).toContain("4 broken");
  });

  it("keeps at most 140 parts", () => {
    const c = checkPlan(plan(Array.from({ length: 200 }, (_, i) => part(`Floor tile ${i}`))));
    expect(c.ok && c.plan.parts.length).toBe(VISION_LIMITS.maxParts);
  });
});

describe("visionCost", () => {
  it("prices a read from the token counts", () => {
    expect(visionCost("claude-sonnet-5-5", { input: 3000, output: 6000 })).toBeCloseTo(0.066, 6);
    expect(visionCost("some-other-model", { input: 1, output: 1 })).toBeNull();
  });
});

/** The route against a stand-in for the Claude API on localhost: what it sends, and what it does with the answer. */
describe("POST /api/vision/scene", () => {
  let server: Server;
  let seen: { headers: Record<string, unknown>; body: Record<string, unknown> } | null = null;
  let answer: { status: number; json: unknown } = { status: 200, json: {} };

  beforeAll(async () => {
    server = createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => {
        seen = { headers: req.headers, body: JSON.parse(raw) };
        const msg = answer.json as { content?: { text: string }[]; stop_reason?: string; usage?: { input_tokens: number; output_tokens: number } };
        if (answer.status !== 200 || !(seen.body as { stream?: boolean }).stream || !msg.content) {
          res.writeHead(answer.status, { "content-type": "application/json" });
          res.end(JSON.stringify(answer.json));
          return;
        }
        // the route streams: answer as server-sent events, the way the API does
        const ev = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(ev("message_start", { message: { ...msg, content: [], stop_reason: null, usage: { input_tokens: msg.usage!.input_tokens, output_tokens: 1 } } }));
        res.write(ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } }));
        res.write(ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: msg.content[0]?.text ?? "" } }));
        res.write(ev("content_block_stop", { index: 0 }));
        res.write(ev("message_delta", { delta: { stop_reason: msg.stop_reason, stop_sequence: null }, usage: { output_tokens: msg.usage!.output_tokens } }));
        res.write(ev("message_stop", {}));
        res.end();
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
    delete process.env.ANTHROPIC_BASE_URL;
    delete process.env.ANTHROPIC_API_KEY;
  });

  const call = async (origin = "http://localhost:3000") => {
    const { POST } = await import("@/app/api/vision/scene/route");
    const req = new Request("http://localhost:3000/api/vision/scene", {
      method: "POST",
      headers: { "content-type": "application/json", origin, host: "localhost:3000" },
      body: JSON.stringify({ photos: [{ direction: "front", mediaType: "image/jpeg", data: PIXEL }], sizes, notes: "" }),
    });
    return POST(req);
  };
  const message = (text: string, stop = "end_turn") => ({
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-5-5",
    content: [{ type: "text", text }],
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 2500, output_tokens: 5000 },
  });

  it("says plainly when the server has no API key", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const res = await call();
    expect(res.status).toBe(503);
    const { message } = await res.json();
    expect(message).toContain("switched off");
    // planners never see the provider or its settings by name
    expect(message).not.toMatch(/claude|anthropic/i);
  });

  it("refuses a call from another site", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    expect((await call("https://elsewhere.example")).status).toBe(403);
  });

  it("asks Opus 5.5 at extra-high effort, with the short prompt, for the schema with the photo, and returns the checked plan and its cost", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    answer = { status: 200, json: message(JSON.stringify(plan())) };
    const res = await call();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.plan.parts).toHaveLength(7);
    // Opus 5.5 at the app's price table: 2500 × $4 + 5000 × $20 per million tokens
    expect(json.costUsd).toBeCloseTo(0.11, 6);
    const body = seen!.body as { model: string; system: string; fallbacks: unknown; output_config: { effort: string; format: { type: string; schema: { properties: Record<string, unknown> } } }; messages: { content: { type: string }[] }[] };
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.system).toContain("Recreate everything you see");
    expect(body.fallbacks).toBe("default");
    expect(String(seen!.headers["anthropic-beta"])).toContain("server-side-fallback-2026-07-01");
    expect(body.output_config.effort).toBe("xhigh");
    expect(body.output_config.format.type).toBe("json_schema");
    expect(Object.keys(body.output_config.format.schema.properties)).toEqual(["width", "length", "height", "parts"]);
    expect(body.messages[0].content.some((b) => b.type === "image")).toBe(true);
  });

  it("turns a refusal and an unusable plan into messages for the planner", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    answer = { status: 200, json: message("", "refusal") };
    expect((await call()).status).toBe(422);
    answer = { status: 200, json: message(JSON.stringify(plan([part("Floor")]))) };
    const res = await call();
    expect(res.status).toBe(502);
    expect((await res.json()).message).toContain("too few parts");
  });

  it("reports a rejected key without leaking it", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    answer = { status: 401, json: { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } } };
    const res = await call();
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain("test-key");
  });
});
