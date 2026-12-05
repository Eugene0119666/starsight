import { describe, expect, it } from "vitest";
import { Hi3dError, MAX_PROMPT, MAX_REFERENCES_BASE64, decorPrompt, glbLinks, mayUse, readBalance, readQuote, readQuoteRequest, readRpcReply, readTask, toolOutput } from "@/lib/hi3d/core";

describe("Hi3D MCP replies", () => {
  it("reads a JSON-RPC reply sent as plain JSON or as server-sent events", () => {
    expect(readRpcReply("application/json", '{"jsonrpc":"2.0","id":3,"result":{"ok":true}}', 3)?.result).toEqual({ ok: true });
    const sse = 'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\nevent: message\ndata: {"jsonrpc":"2.0","id":7,"result":{"n":1}}\n\n';
    expect(readRpcReply("text/event-stream", sse, 7)?.result).toEqual({ n: 1 });
    expect(readRpcReply("text/event-stream", sse, 8)).toBeNull();
    expect(readRpcReply("application/json", "<html>", 1)).toBeNull();
  });

  it("takes a tool's structured content, else its text, and turns a tool error into an error", () => {
    expect(toolOutput({ content: [{ type: "text", text: "x" }], structuredContent: { balance: 120 } })).toEqual({ balance: 120 });
    expect(toolOutput({ content: [{ type: "text", text: '{"quote_id":"q1"}' }] })).toEqual({ quote_id: "q1" });
    expect(toolOutput({ content: [{ type: "text", text: "plain words" }] })).toBe("plain words");
    expect(() => toolOutput({ isError: true, content: [{ type: "text", text: "Not enough credits" }] })).toThrow("Not enough credits");
  });

  it("finds the quote, balance and task fields however deeply Hi3D nests them", () => {
    expect(readQuote({ data: { quote: { quote_id: "qt_123", credits: "45" } } })).toEqual({ quoteId: "qt_123", credits: 45 });
    expect(() => readQuote({ data: {} })).toThrow(Hi3dError);
    expect(readBalance({ account: { balance: 255 } })).toBe(255);
    // Hi3D's own field names: the price is estimated_points and the balance available_points
    const hi3dQuote = { quote_id: "quote_qfsJ7Le", available_points: 1095, quote: { estimated_points: 45, can_submit: true } };
    expect(readQuote(hi3dQuote)).toEqual({ quoteId: "quote_qfsJ7Le", credits: 45 });
    expect(readBalance({ billing_source: "main_site_personal_points", available_points: 1050 })).toBe(1050);
    expect(readBalance({ balance: { available_points: "1,050" } })).toBe(1050);
    expect(readTask({ stage: "succeeded", status: "succeeded", progress: "100%" })).toMatchObject({ state: "done", progress: 100 });
    expect(readTask({ task: { status: "SUCCEEDED", progress: 1 } })).toMatchObject({ state: "done", progress: 100 });
    expect(readTask({ status: "running", progress: 40, next_poll_after: 1 })).toMatchObject({ state: "running", progress: 40, nextPollSec: 3 });
    expect(readTask({ status: "failed", error: "bad image" })).toMatchObject({ state: "failed", message: "bad image" });
    expect(readTask({ status: "queued" }).nextPollSec).toBe(10);
  });

  it("collects only https GLB links from the outputs", () => {
    const out = { files: [{ url: "https://cdn.hi3d.ai/x/model.glb?sig=1" }, { url: "https://cdn.hi3d.ai/x/preview.png" }, { url: "http://cdn.hi3d.ai/x/old.glb" }], page: "https://hi3d.ai/m/1" };
    expect(glbLinks(out)).toEqual(["https://cdn.hi3d.ai/x/model.glb?sig=1"]);
  });
});

describe("who may spend credits", () => {
  const KEY = "a-long-admin-key-0001";
  it("needs the server's admin key, and a long one", () => {
    expect(mayUse(KEY, KEY)).toBe(true);
    expect(mayUse(KEY, "a-long-admin-key-0002")).toBe(false);
    expect(mayUse(KEY, null)).toBe(false);
    expect(mayUse(undefined, "anything")).toBe(false);
    expect(mayUse("short", "short")).toBe(false);
  });
});

describe("spending", () => {
  it("only confirms a quote this server got from Hi3D", async () => {
    const { startModel } = await import("@/lib/hi3d/server");
    await expect(startModel("qt_made_up_by_a_browser")).rejects.toThrow("expired");
  });
});

describe("asking Hi3D for a price", () => {
  const pic = { image: "QUJD", mime: "image/jpeg" };

  it("takes 1 to 4 pictures and a description, and the older single photo", () => {
    expect(readQuoteRequest({ references: [pic, pic], prompt: "  a floral arch  " })).toEqual({ references: [pic, pic], prompt: "a floral arch" });
    expect(readQuoteRequest({ image: "QUJD", mime: "image/png" })).toEqual({ references: [{ image: "QUJD", mime: "image/png" }], prompt: "" });
    expect(readQuoteRequest({ references: [] })).toHaveProperty("error");
    expect(readQuoteRequest({ references: [pic, pic, pic, pic, pic] })).toHaveProperty("error");
    expect(readQuoteRequest(null)).toHaveProperty("error");
  });

  it("refuses odd pictures, too much in total and a long description", () => {
    expect(readQuoteRequest({ references: [{ image: "not base64!", mime: "image/jpeg" }] })).toHaveProperty("error");
    expect(readQuoteRequest({ references: [{ image: "QUJD", mime: "image/gif" }] })).toHaveProperty("error");
    const half = "A".repeat(MAX_REFERENCES_BASE64 / 2 + 10);
    expect(readQuoteRequest({ references: [{ image: half, mime: "image/jpeg" }, { image: half, mime: "image/jpeg" }] })).toHaveProperty("error");
    expect(readQuoteRequest({ references: [pic], prompt: "x".repeat(MAX_PROMPT + 1) })).toHaveProperty("error");
  });

  it("fills the décor description from the item", () => {
    const t = decorPrompt({ name: "Floral arch ", category: "Arch", widthCm: 240, depthCm: 60, heightCm: 250, colours: ["ivory", "sage"] });
    expect(t).toContain("standalone arch prop");
    expect(t).toContain("Floral arch.");
    expect(t).toContain("2.4 × 0.6 × 2.5 m");
    expect(t).toContain("ivory, sage");
    expect(t).not.toContain("[");
    expect(t.length).toBeLessThanOrEqual(MAX_PROMPT);
  });
});
