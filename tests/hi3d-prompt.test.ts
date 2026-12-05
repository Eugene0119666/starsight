import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MAX_PROMPT } from "@/lib/hi3d/core";
import { cleanPrompt, hi3dPromptSystem, itemFacts, promptUserContent, readPromptRequest } from "@/lib/hi3d/prompt";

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
const ref = { image: PIXEL, mime: "image/png" };

describe("readPromptRequest", () => {
  it("takes a venue or an item with 1 to 4 pictures, and tidies the name and facts", () => {
    const r = readPromptRequest({ kind: "item", references: [ref, ref], name: "  Rose   arch ", facts: "arch\n2 m wide" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.req).toMatchObject({ kind: "item", name: "Rose arch", facts: "arch 2 m wide" });
  });

  it("refuses an unknown kind, no pictures, too many and a broken picture", () => {
    expect(readPromptRequest({ kind: "room", references: [ref] }).ok).toBe(false);
    expect(readPromptRequest({ kind: "venue", references: [] }).ok).toBe(false);
    expect(readPromptRequest({ kind: "venue", references: [ref, ref, ref, ref, ref] }).ok).toBe(false);
    expect(readPromptRequest({ kind: "venue", references: [{ image: "not base64!", mime: "image/png" }] }).ok).toBe(false);
  });
});

describe("the prompt Claude is asked for", () => {
  it("labels the pictures Front, Back, Left, Right and sends the facts as data", () => {
    const r = readPromptRequest({ kind: "venue", references: [ref, ref], name: "Village hall", facts: "" });
    if (!r.ok) throw new Error(r.error);
    const c = promptUserContent(r.req);
    expect(c.map((b) => b.type)).toEqual(["text", "image", "text", "image", "text"]);
    expect(c[0]).toEqual({ type: "text", text: "Picture 1: Front." });
    expect(c[2]).toEqual({ type: "text", text: "Picture 2: Back." });
    const last = c[4];
    expect(last.type === "text" && last.text).toContain('"name":"Village hall"');
  });

  it("asks for an open-backed cutaway of a venue and for the item alone, and says nobody edits it", () => {
    expect(hi3dPromptSystem("venue")).toContain("open-backed cutaway");
    expect(hi3dPromptSystem("item")).toContain("no background, floor, people or other objects");
    expect(hi3dPromptSystem("item")).toContain("nobody reads or edits it");
  });

  it("gives Claude the item's size in metres and its colours", () => {
    expect(itemFacts({ category: "Arch", widthCm: 200, depthCm: 60, heightCm: 240, colours: ["blush", "ivory"] })).toBe("Arch for an event setup; real size about 2 × 0.6 × 2.4 m (width × depth × height); colours blush, ivory");
  });
});

describe("cleanPrompt", () => {
  it("drops a label and wrapping quotes and joins the lines", () => {
    expect(cleanPrompt('Prompt: "Reconstruct the hall.\n\nKeep the front open."')).toBe("Reconstruct the hall. Keep the front open.");
  });

  it("keeps a long answer under Hi3D's limit, cut at a sentence end", () => {
    const long = "Model the arch with roses. ".repeat(60);
    const c = cleanPrompt(long);
    expect(c.length).toBeLessThanOrEqual(MAX_PROMPT);
    expect(c.endsWith(".")).toBe(true);
  });
});

describe("POST /api/hi3d/prompt", () => {
  let server: Server;
  let seen: { headers: IncomingHttpHeaders; body: Record<string, unknown> } | null = null;
  let answer: { status: number; json: unknown } = { status: 200, json: {} };

  beforeAll(async () => {
    server = createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => {
        seen = { headers: req.headers, body: JSON.parse(raw) };
        res.writeHead(answer.status, { "content-type": "application/json" });
        res.end(JSON.stringify(answer.json));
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

  const call = async () => {
    const { POST } = await import("@/app/api/hi3d/prompt/route");
    return POST(
      new Request("http://localhost:3000/api/hi3d/prompt", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:3000", host: "localhost:3000" },
        body: JSON.stringify({ kind: "venue", references: [ref], name: "Village hall", facts: "" }),
      }),
    );
  };
  const message = (text: string, stop = "end_turn") => ({
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-5-5",
    content: [{ type: "text", text }],
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 1800, output_tokens: 300 },
  });

  it("needs a signed-in planner, like the other Hi3D routes", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    auth.signedIn = false;
    try {
      expect((await call()).status).toBe(401);
    } finally {
      auth.signedIn = true;
    }
  });

  it("says Claude is off when the server has no API key, so the browser can send the template instead", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const res = await call();
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("claude_off");
  });

  it("asks Sonnet 5.5 with the venue rules and returns the tidied prompt and its cost", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    answer = { status: 200, json: message('"Reconstruct the visible interior as a single open-backed venue cutaway with a timber floor and a raised far stage."') };
    const res = await call();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.prompt).toBe("Reconstruct the visible interior as a single open-backed venue cutaway with a timber floor and a raised far stage.");
    expect(json.costUsd).toBeCloseTo(0.0066, 6);
    expect(seen?.body.model).toBe("claude-sonnet-5-5");
    expect(String(seen?.body.system)).toContain("open-backed cutaway");
    expect((seen?.body.output_config as { effort: string }).effort).toBe("medium");
  });

  it("passes on a refusal and an empty answer as messages", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    answer = { status: 200, json: message("", "refusal") };
    expect((await call()).status).toBe(422);
    answer = { status: 200, json: message("ok") };
    expect((await call()).status).toBe(502);
  });
});
