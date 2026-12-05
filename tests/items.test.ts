import { describe, expect, it } from "vitest";
import { MODEL_RE, emptyItem, needsReReview, validateItem } from "@/lib/items";

const good = { ...emptyItem(), name: "Floral arch", vendor: "Melati Florist", widthCm: 240, depthCm: 60, heightCm: 240, priceSen: 35000, colours: ["#f3ead7"] };

describe("validateItem", () => {
  it("accepts a complete item", () => {
    expect(validateItem(good)).toEqual({});
  });

  it("asks for name, vendor and real sizes", () => {
    const e = validateItem(emptyItem());
    expect(Object.keys(e).sort()).toEqual(["depthCm", "heightCm", "name", "vendor", "widthCm"]);
  });

  it("rejects prices that are not whole sen or out of range", () => {
    expect(validateItem({ ...good, priceSen: 10.5 }).priceSen).toBeDefined();
    expect(validateItem({ ...good, priceSen: -1 }).priceSen).toBeDefined();
    expect(validateItem({ ...good, priceSen: 0 }).priceSen).toBeUndefined();
  });

  it("only accepts model files from public/models", () => {
    expect(MODEL_RE.test("/models/arch.glb")).toBe(true);
    expect(MODEL_RE.test("/models/../secret.glb")).toBe(false);
    expect(MODEL_RE.test("https://example.com/arch.glb")).toBe(false);
    expect(validateItem({ ...good, modelUrl: "/models/a b.glb" }).modelUrl).toBeDefined();
  });

  it("limits colours to four hex values", () => {
    expect(validateItem({ ...good, colours: ["#000000", "#111111", "#222222", "#333333", "#444444"] }).colours).toBeDefined();
    expect(validateItem({ ...good, colours: ["red"] }).colours).toBeDefined();
  });
});

describe("needsReReview", () => {
  it("is true when size or price changes, false for name or colour", () => {
    const before = { widthCm: 240, depthCm: 60, heightCm: 240, priceSen: 35000, priceUnit: "rent" as const };
    expect(needsReReview(before, { ...good, widthCm: 250 })).toBe(true);
    expect(needsReReview(before, { ...good, priceSen: 36000 })).toBe(true);
    expect(needsReReview(before, { ...good, name: "Arch", colours: [] })).toBe(false);
  });
});
