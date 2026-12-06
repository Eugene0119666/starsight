import { describe, expect, it } from "vitest";
import { checkOptions, readSuggestRequest, suggestUserText, type LayoutOptionsAnswer } from "@/lib/layout-suggest";

const raw = {
  brief: { couple: "Nurul & Hakim", style: "Traditional Malay", palette: ["#0f5132", "#d4af37"], guests: 120, budgetSen: 500000, types: ["Arch", "Florals"], note: "" },
  area: { key: "floor", label: "Floor", xFrom: -425, xTo: 425, zFront: -825, zBack: 825, heightCm: 600 },
  blocked: [{ name: "Table set 1", kind: "circle", xCm: -212, zCm: 268, w: 295, d: 295 }],
  catalogue: [
    { id: "arch", name: "Floral arch", category: "Arch", widthCm: 240, depthCm: 60, heightCm: 240, priceSen: 35000, colours: ["#f3ead7"] },
    { id: "stand", name: "Flower stand", category: "Florals", widthCm: 45, depthCm: 45, heightCm: 120, priceSen: 8000, colours: [] },
    { id: "lantern", name: "Paper lantern", category: "Lighting", widthCm: 30, depthCm: 30, heightCm: 45, priceSen: 1500, colours: [] },
    { id: "tower", name: "Tall tower", category: "Arch", widthCm: 100, depthCm: 100, heightCm: 900, priceSen: 1000, colours: [] },
  ],
};
const req = () => {
  const r = readSuggestRequest(raw);
  if (!r.ok) throw new Error(r.error);
  return r.req;
};
const item = (itemId: string, xCm: number, zCm: number, extra = {}) => ({ itemId, qty: 1, xCm, zCm, rotationDeg: 0, tint: null, reason: "r", ...extra });

describe("suggest layouts: request", () => {
  it("reads a good request and refuses one without catalogue or area", () => {
    expect(req().catalogue).toHaveLength(4);
    expect(readSuggestRequest({ ...raw, catalogue: [] }).ok).toBe(false);
    expect(readSuggestRequest({ ...raw, area: { xFrom: 0, xTo: 50, zFront: 0, zBack: 50 } }).ok).toBe(false);
  });
  it("sends the catalogue ids and what already stands there", () => {
    const text = JSON.parse(suggestUserText(req(), ["Classic emerald"]));
    expect(text.catalogue.map((c: { id: string }) => c.id)).toEqual(["arch", "stand", "lantern", "tower"]);
    expect(text.alreadyStanding[0].name).toBe("Table set 1");
    expect(text.avoidTheseOptionsAlreadyShown).toEqual(["Classic emerald"]);
    expect(text.brief.customer).toBe("Nurul & Hakim");
    expect(text.brief.couple).toBeUndefined();
  });
});

describe("suggest layouts: code checks every piece", () => {
  it("drops unknown items, wrong types and items taller than the room", () => {
    const answer: LayoutOptionsAnswer = { options: [{ title: "A", idea: "i", items: [item("ghost", 0, 0), item("lantern", 0, 0), item("tower", 0, 0), item("arch", 0, 700)] }] };
    const [o] = checkOptions(answer, req());
    expect(o.items.map((i) => i.itemId)).toEqual(["arch"]);
    expect(o.notes.join(" ")).toMatch(/not in the catalogue/);
    expect(o.notes.join(" ")).toMatch(/Paper lantern: not one of the ticked types/);
    expect(o.notes.join(" ")).toMatch(/Tall tower: taller than the room/);
  });
  it("keeps items inside the area and moves them off a table set", () => {
    const answer: LayoutOptionsAnswer = { options: [{ title: "A", idea: "i", items: [item("arch", 5000, 0), item("stand", -212, 268)] }] };
    const [o] = checkOptions(answer, req());
    expect(o.items[0].xCm).toBe(425 - 120);
    const stand = o.items[1];
    expect(Math.hypot(stand.xCm + 212, stand.zCm - 268)).toBeGreaterThanOrEqual(147.5 + 22);
    expect(o.notes.join(" ")).toMatch(/Moved Flower stand/);
  });
  it("snaps turns, keeps palette tints only as hex, and stays within the budget", () => {
    const tight = { ...req(), brief: { ...req().brief, budgetSen: 40000 } };
    const answer: LayoutOptionsAnswer = { options: [{ title: "A", idea: "i", items: [item("arch", 0, 700, { rotationDeg: 95, tint: "#D4AF37" }), item("stand", -300, 700), item("stand", 300, 700)] }] };
    const [o] = checkOptions(answer, tight);
    expect(o.items[0].rotationDeg).toBe(90);
    expect(o.items[0].tint).toBe("#d4af37");
    expect(o.totalSen).toBeLessThanOrEqual(40000);
    expect(o.items.map((i) => i.itemId)).toEqual(["arch"]);
    expect(o.notes.join(" ")).toMatch(/to stay within RM 400/);
  });
  it("does not stack two suggested items on each other", () => {
    const answer: LayoutOptionsAnswer = { options: [{ title: "A", idea: "i", items: [item("stand", 0, 0), item("stand", 0, 0)] }] };
    const [o] = checkOptions(answer, req());
    expect(o.items).toHaveLength(2);
    expect(Math.hypot(o.items[0].xCm - o.items[1].xCm, o.items[0].zCm - o.items[1].zCm)).toBeGreaterThanOrEqual(44);
  });
});

describe("event type and what the customer wants", () => {
  it("are read from the brief and sent to the model", () => {
    const r = readSuggestRequest({ ...raw, brief: { ...raw.brief, eventType: "Birthday", want: "  pastel balloons and a photo corner " } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.req.brief.eventType).toBe("Birthday");
    expect(r.req.brief.want).toBe("pastel balloons and a photo corner");
    const text = suggestUserText(r.req);
    expect(text).toContain("Birthday");
    expect(text).toContain("photo corner");
  });
});
