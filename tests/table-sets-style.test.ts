import { describe, expect, it } from "vitest";
import { SEAT_OPTIONS, layoutTableItem, seatsPerSet, tableSetCount, tableSetItem, tableSetLabel } from "@/lib/table-sets";
import { TABLE_SETS_LINE, defaultLines, syncTableSetsLine, tableSetsLine } from "@/lib/budget";
import type { Layout } from "@/lib/types";

const layout = (p: Partial<Layout> = {}): Layout => ({ tableShape: "round", focal: "stage", aisle: true, florals: "light", lighting: "warm", ...p });

describe("table set style", () => {
  it("keeps the usual chairs when none are chosen, and only allows the listed counts", () => {
    expect(seatsPerSet("round")).toBe(10);
    expect(seatsPerSet("long")).toBe(12);
    expect(seatsPerSet("round", 12)).toBe(12);
    expect(seatsPerSet("round", 14)).toBe(10);
    expect(SEAT_OPTIONS.long).toContain(14);
    expect(tableSetCount(120, "round", 12)).toBe(10);
    expect(tableSetCount(120, "long", 8)).toBe(15);
  });

  it("names and sizes the set for its chairs, and colours the chairs by style", () => {
    expect(tableSetItem("round").name).toBe("Round table + 10 chairs");
    expect(tableSetItem("round").widthCm).toBe(295);
    expect(tableSetItem("long").widthCm).toBe(385);
    expect(tableSetItem("round", 12).widthCm).toBeGreaterThan(295);
    expect(tableSetItem("long", 14).widthCm).toBeGreaterThan(385);
    const gold = layoutTableItem(layout({ seats: 8, chairStyle: "chiavari" }));
    expect(gold.name).toBe("Round table + 8 chairs");
    expect(gold.colours[1]).toBe("#c9a24a");
    expect(tableSetLabel(layout({ tableShape: "long", seats: 14, chairStyle: "crossback" }))).toBe("Rectangle table + 14 wooden cross-back chairs");
  });

  it("puts the table sets in the starting quote and keeps the line in step with the brief", () => {
    const ev = { guests: 200, venueType: "Ballroom" as const, layout: layout({ chairStyle: "chiavari" }) };
    const line = defaultLines(ev).find((l) => l.id === TABLE_SETS_LINE)!;
    expect(line).toMatchObject({ qty: 20, unitCost: 150, item: "Round table + 10 gold Chiavari chairs" });
    const lines = [line];
    const moved = syncTableSetsLine({ guests: 240, layout: layout({ seats: 12, chairStyle: "banquet" }), lines })!;
    expect(moved[0]).toMatchObject({ qty: 20, unitCost: 80, item: "Round table + 12 banquet chairs with covers" });
    const priced = [{ ...line, unitCost: 210 }];
    expect(syncTableSetsLine({ guests: 200, layout: layout({ chairStyle: "crossback" }), lines: priced })![0].unitCost).toBe(210);
    expect(syncTableSetsLine({ guests: 200, layout: layout({ chairStyle: "chiavari" }), lines })).toBeNull();
    expect(syncTableSetsLine({ guests: 200, layout: layout(), lines: [] })).toBeNull();
    expect(tableSetsLine({ guests: 0, layout: layout() }).qty).toBe(0);
  });
});
