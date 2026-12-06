import { describe, expect, it } from "vitest";
import { depth, type Shape } from "@/lib/overlap";
import { seedItems } from "@/lib/seed";
import type { SeenObject } from "@/lib/venue-kit";
import { DRAWN_NOTE, drawnItemFields, matchItem, objectsToPlacements, PHOTO_PREFIX } from "@/lib/venue-objects";
import type { Item, Space } from "@/lib/types";

const items = seedItems();
const room: Space = { kind: "room", widthCm: 1800, depthCm: 3000, heightCm: 600, kit: null, venueModel: null, pieces: null };
const byId = (id: string) => items.find((i) => i.id === id)!;

describe("matchItem", () => {
  it("picks the catalogue item for each kind by category and name", () => {
    expect(matchItem("arch", items)?.category).toBe("Arch");
    expect(matchItem("candelabra", items)?.name).toMatch(/candelabra/i);
    expect(matchItem("aisle-light", items)?.name).toMatch(/aisle|floor light|crystal/i);
    expect(matchItem("cake", items)?.name).toMatch(/cake/i);
    expect(matchItem("lounge-seating", items)?.name).toMatch(/rattan|sofa|lounge/i);
  });

  it("prefers the catalogue item whose name matches what was seen", () => {
    expect(matchItem("arch", items, "Floral arch on stage")?.name).toBe("Floral arch");
    expect(matchItem("arch", items, "pink balloon arch")?.name).toMatch(/balloon arch/i);
    const noFloral = items.filter((i) => i.name !== "Floral arch");
    expect(matchItem("arch", noFloral, "Floral arch on stage")?.category).toBe("Arch");
  });

  it("never stands in tables, unknown things, templates or items still in review", () => {
    expect(matchItem("round-tables", items)).toBeNull();
    expect(matchItem("other", items)).toBeNull();
    const onlyHidden: Item[] = items.filter((i) => i.category === "Template" || i.status !== "approved");
    expect(matchItem("cake", onlyHidden)).toBeNull();
    expect(matchItem("welcome-sign", items)?.status).toBe("approved");
  });
});

describe("objectsToPlacements", () => {
  const seen: SeenObject[] = [
    { kind: "round-tables", name: "round banquet tables", count: 24, where: "centre" },
    { kind: "aisle-light", name: "crystal aisle stands", count: 12, where: "aisle" },
    { kind: "arch", name: "flower arch", count: 1, where: "back" },
    { kind: "candelabra", name: "gold candelabra", count: 3, where: "front" },
    { kind: "other", name: "ice sculpture", count: 2, where: "front" },
  ];
  const r = objectsToPlacements(seen, items, room);

  it("sets the table shape and the aisle, and leaves table sets to the guest count", () => {
    expect(r.layout).toEqual({ tableShape: "round", aisle: true });
    expect(r.tablesSeen).toBe(24);
    expect(r.placements.some((p) => byId(p.itemId).category === "Furniture" && /table/i.test(byId(p.itemId).name))).toBe(false);
  });

  it("places at most 8 of one kind, inside the room and clear of each other", () => {
    const lights = r.placements.filter((p) => /aisle|floor light|crystal/i.test(byId(p.itemId).name));
    expect(lights.length).toBe(8);
    const shapes: Shape[] = r.placements.map((p) => {
      const it = byId(p.itemId);
      const turned = p.rotationDeg === 90 || p.rotationDeg === 270;
      const w = turned ? it.depthCm : it.widthCm, d = turned ? it.widthCm : it.depthCm;
      expect(Math.abs(p.xCm) + w / 2).toBeLessThanOrEqual(room.widthCm / 2);
      expect(Math.abs(p.zCm) + d / 2).toBeLessThanOrEqual(room.depthCm / 2);
      return { id: p.id, area: "floor", x: p.xCm, z: p.zCm, kind: "rect", w, d };
    });
    for (let a = 0; a < shapes.length; a++) for (let b = a + 1; b < shapes.length; b++) expect(depth(shapes[a], shapes[b])).toBeLessThanOrEqual(1);
    expect(r.placements.every((p) => p.id.startsWith(PHOTO_PREFIX) && p.qty === 1 && p.tint === null)).toBe(true);
    expect(new Set(r.placements.map((p) => p.id)).size).toBe(r.placements.length);
  });

  it("puts the arch at the back wall and lists what the catalogue lacks", () => {
    const arch = r.placements.find((p) => byId(p.itemId).category === "Arch")!;
    expect(arch.zCm).toBeGreaterThan(room.depthCm / 2 - 200);
    expect(r.added.some((a) => a.includes("for “flower arch”"))).toBe(true);
    expect(r.missing).toEqual(["ice sculpture × 2"]);
  });

  it("skips an item too big for the room", () => {
    const tiny: Space = { ...room, widthCm: 200, depthCm: 200 };
    const t = objectsToPlacements([{ kind: "arch", name: "arch", count: 1, where: "back" }], items, tiny);
    expect(t.placements).toEqual([]);
    expect(t.added).toEqual([]);
  });
});

describe("drawing décor the catalogue lacks", () => {
  const items = seedItems();
  const room: Space = { kind: "room", widthCm: 1800, depthCm: 3000, heightCm: 600, kit: null, pieces: null, venueModel: null } as Space;
  const seen: SeenObject[] = [
    { kind: "other", name: "Champagne tower", count: 1, where: "front" },
    { kind: "other", name: "acrylic podium", count: 1, where: "back" },
    { kind: "other", name: "Champagne tower", count: 1, where: "left" },
  ];

  it("sizes stand-ins roughly by name and marks them as drawn", () => {
    const tower = drawnItemFields("Champagne tower");
    expect(tower).toMatchObject({ name: "Champagne tower", category: "Table decor", widthCm: 90, heightCm: 160, priceSen: 0, note: DRAWN_NOTE });
    expect(drawnItemFields("acrylic podium")).toMatchObject({ name: "Acrylic podium", category: "Other", widthCm: 60, heightCm: 120 });
    expect(drawnItemFields("mystery thing")).toMatchObject({ widthCm: 80, depthCm: 80, heightCm: 120 });
  });

  it("places a drawn item for each unmatched thing, reusing one item per name", () => {
    const made: Item[] = [];
    const draw = (name: string) => {
      const f = drawnItemFields(name);
      const found = made.find((m) => m.name === f.name);
      if (found) return found;
      const it = { ...f, id: `drawn-${made.length}`, status: "approved", createdAt: 0, reviewedAt: null } as Item;
      made.push(it);
      return it;
    };
    const r = objectsToPlacements(seen, items, room, draw);
    expect(made.map((m) => m.name)).toEqual(["Champagne tower", "Acrylic podium"]);
    expect(r.placements.filter((p) => p.itemId.startsWith("drawn-"))).toHaveLength(3);
    expect(r.drawn).toEqual(["Champagne tower", "Acrylic podium", "Champagne tower"]);
    expect(r.missing).toEqual([]);
    const without = objectsToPlacements(seen, items, room);
    expect(without.missing).toHaveLength(3);
    expect(without.drawn).toEqual([]);
  });
});
