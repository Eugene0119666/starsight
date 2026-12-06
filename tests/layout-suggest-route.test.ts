import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/guards", () => ({
  noStoreHeaders: { "Cache-Control": "no-store" },
  requireApiAdmin: async () => ({ ok: false, response: Response.json({ error: "forbidden" }, { status: 403 }) }),
  requireApiUser: async () => ({ ok: true, user: { id: "u_test", role: "planner" }, sessionId: "s_test" }),
}));

const body = {
  brief: { couple: "Nurul & Hakim", style: "Traditional Malay", palette: ["#0f5132"], guests: 120, budgetSen: null, types: [], note: "" },
  area: { key: "floor", label: "Floor", xFrom: -425, xTo: 425, zFront: -825, zBack: 825, heightCm: 600 },
  blocked: [{ name: "Table set 1", kind: "circle", xCm: -212, zCm: 268, w: 295, d: 295 }],
  catalogue: [{ id: "arch", name: "Floral arch", category: "Arch", widthCm: 240, depthCm: 60, heightCm: 240, priceSen: 35000, colours: [] }],
};
const answerJson = { options: ["Classic", "Garden", "Minimal"].map((title) => ({ title, idea: "An idea.", items: [{ itemId: "arch", qty: 1, xCm: 0, zCm: 700, rotationDeg: 0, tint: null, reason: "Frames the couple." }] })) };

describe("POST /api/layout/suggest", () => {
  let server: Server;
  let seen: { body: Record<string, unknown> } | null = null;
  beforeAll(async () => {
    server = createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => {
        seen = { body: JSON.parse(raw) };
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ id: "msg", type: "message", role: "assistant", model: "claude-sonnet-5-5", content: [{ type: "text", text: JSON.stringify(answerJson) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 3000, output_tokens: 1500 } }));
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
    const { POST } = await import("@/app/api/layout/suggest/route");
    return POST(new Request("http://localhost:3000/api/layout/suggest", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000", host: "localhost:3000" }, body: JSON.stringify(body) }));
  };

  it("is switched off without a key, in plain words", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const res = await call();
    expect(res.status).toBe(503);
    expect((await res.json()).message).not.toMatch(/claude|anthropic/i);
  });

  it("asks for three options with the schema and returns them checked", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    const res = await call();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.options).toHaveLength(3);
    expect(json.options[0].items[0]).toMatchObject({ itemId: "arch", xCm: 0, zCm: 700 });
    expect(json.options[0].totalSen).toBe(35000);
    const sent = seen!.body as { model: string; output_config: { effort: string; format: { type: string } }; messages: { content: string }[] };
    expect(sent.model).toBe("claude-sonnet-5-5");
    expect(sent.output_config.effort).toBe("low");
    expect(sent.output_config.format.type).toBe("json_schema");
    expect(JSON.parse(sent.messages[0].content).catalogue[0].id).toBe("arch");
  });
});
