import { describe, expect, it } from "vitest";
import { fmtSen, itemLines, itemQuote, toSen } from "@/lib/quote";
import { totals } from "@/lib/budget";
import { seedDB, seedItems } from "@/lib/seed";
import type { Placement } from "@/lib/types";

const items = seedItems();
const pl = (itemId: string, qty: number): Placement => ({ id: `${itemId}-${qty}`, itemId, qty, xCm: 0, zCm: 0, rotationDeg: 0, tint: null });

describe("money in sen", () => {
  it("converts RM to whole sen without float drift", () => {
    expect(toSen(0.1) + toSen(0.2)).toBe(30);
    expect(toSen(19.99)).toBe(1999);
  });

  it("formats sen as RM", () => {
    expect(fmtSen(58000)).toBe("RM 580");
    expect(fmtSen(123450)).toBe("RM 1,234.50");
    expect(fmtSen(null)).toBe("—");
  });
});

describe("item quote", () => {
  it("matches the plan's worked example: arch + 10 lanterns + RM80 delivery = RM580", () => {
    const q = itemQuote({ placements: [pl("it-arch", 1), pl("it-lantern", 10)], deliverySen: 8000 }, items);
    expect(q.itemsSen).toBe(50000);
    expect(q.totalSen).toBe(58000);
    expect(fmtSen(q.totalSen)).toBe("RM 580");
  });

  it("groups placements of the same item into one line", () => {
    const lines = itemLines([pl("it-stand", 1), pl("it-arch", 1), pl("it-stand", 2)], items);
    expect(lines.map((l) => [l.itemId, l.qty, l.subtotalSen])).toEqual([
      ["it-stand", 3, 24000],
      ["it-arch", 1, 35000],
    ]);
  });

  it("charges no delivery when nothing is placed, and skips unknown items", () => {
    expect(itemQuote({ placements: [], deliverySen: 8000 }, items).totalSen).toBe(0);
    expect(itemQuote({ placements: [pl("missing", 3)], deliverySen: 8000 }, items).totalSen).toBe(0);
  });

  it("counts the seeded Priya & Arjun event at RM580", () => {
    const priya = seedDB().events.find((e) => e.id === "priya-arjun")!;
    expect(itemQuote(priya, items).totalSen).toBe(58000);
  });
});

describe("event totals", () => {
  it("adds vendor items to the budget as Quoted", () => {
    const db = seedDB();
    const e = db.events.find((x) => x.id === "aisyah-daniel")!;
    const without = totals(e);
    const withItems = totals(e, db.items);
    const q = itemQuote(e, db.items);
    expect(withItems.items).toBe(q.totalSen / 100);
    expect(withItems.total).toBeCloseTo(without.total + q.totalSen / 100, 6);
    expect(withItems.quoted).toBeCloseTo(without.quoted + q.totalSen / 100, 6);
    expect(withItems.confirmed + withItems.quoted + withItems.estimate).toBeCloseTo(withItems.total, 6);
  });
});
