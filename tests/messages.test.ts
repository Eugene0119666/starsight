import { describe, expect, it } from "vitest";
import { LANGS, clientMessage, whatsappLink } from "@/lib/messages";

const base = { client: "Priya & Arjun", studio: "Studio Bunga", url: "https://example.test/e/priya-arjun", totalSen: 58000 };

describe("client message", () => {
  it.each(LANGS.map((l) => l.v))("%s: has the link, the name and the price from code", (lang) => {
    const m = clientMessage(lang, base);
    expect(m).toContain(base.url);
    expect(m).toContain("Priya & Arjun");
    expect(m).toContain("Studio Bunga");
    expect(m).toContain("RM 580");
  });

  it("leaves the price out when the planner hides it", () => {
    for (const { v } of LANGS) expect(clientMessage(v, { ...base, totalSen: null })).not.toContain("RM");
  });

  it("uses a polite fallback when the client name is empty", () => {
    expect(clientMessage("en", { ...base, client: " " })).toMatch(/^Hi there,/);
  });
});

describe("WhatsApp link", () => {
  it("encodes the whole message, including new lines and &", () => {
    const text = clientMessage("en", base);
    const link = whatsappLink(text);
    expect(link.startsWith("https://wa.me/?text=")).toBe(true);
    expect(decodeURIComponent(link.slice("https://wa.me/?text=".length))).toBe(text);
    expect(link).not.toContain(" ");
    expect(link).not.toContain("&A");
  });
});
