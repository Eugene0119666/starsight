import { describe, expect, it } from "vitest";
import { depth, findOverlaps, freeSpot, overlapIds, shapeOf, shapesFor, worstFor, type Shape } from "@/lib/overlap";
import { tablePlacements, tableRoom, tableSetItem } from "@/lib/table-sets";
import type { Item, Placement } from "@/lib/types";

const item = (id: string, w: number, d: number, extra: Partial<Item> = {}): Item => ({
  id, name: id, vendor: "", category: "Decor", widthCm: w, depthCm: d, heightCm: 100, priceSen: 0, priceUnit: "rent",
  colours: [], photo: null, modelUrl: null, status: "approved", note: "", createdAt: 0, reviewedAt: null, ...extra,
});
const at = (id: string, itemId: string, xCm: number, zCm: number, extra: Partial<Placement> = {}): Placement => ({
  id, itemId, qty: 1, xCm, zCm, rotationDeg: 0, tint: null, ...extra,
});
const rect = (id: string, x: number, z: number, w: number, d: number, area = "floor"): Shape => ({ id, area, x, z, kind: "rect", w, d });

describe("overlap check", () => {
  it("finds two rectangles that overlap, by the smaller side of the overlap", () => {
    expect(depth(rect("a", 0, 0, 200, 100), rect("b", 150, 0, 200, 100))).toBe(50);
    expect(findOverlaps([rect("a", 0, 0, 200, 100), rect("b", 150, 0, 200, 100)])).toEqual([{ a: "a", b: "b", byCm: 50 }]);
  });

  it("does not count edges that only touch, or items apart", () => {
    expect(findOverlaps([rect("a", 0, 0, 200, 100), rect("b", 200, 0, 200, 100)])).toEqual([]);
    expect(findOverlaps([rect("a", 0, 0, 200, 100), rect("b", 500, 0, 200, 100)])).toEqual([]);
  });

  it("ignores items on another area", () => {
    expect(findOverlaps([rect("a", 0, 0, 200, 100, "floor"), rect("b", 0, 0, 200, 100, "stage")])).toEqual([]);
  });

  it("turns the footprint with the item", () => {
    const arch = item("arch", 300, 50);
    const straight = shapeOf(arch, at("p1", "arch", 0, 0));
    const turned = shapeOf(arch, at("p2", "arch", 0, 0, { rotationDeg: 90 }));
    expect([straight.w, straight.d]).toEqual([300, 50]);
    expect([turned.w, turned.d]).toEqual([50, 300]);
    // a 50 cm post 120 cm to the right: hits the straight arch, misses the turned one
    const post = rect("post", 120, 0, 50, 50);
    expect(depth(straight, post)).toBeGreaterThan(1);
    expect(depth(turned, post)).toBeLessThanOrEqual(0);
  });

  it("treats a round table set as a circle", () => {
    const set = shapeOf(tableSetItem("round"), at("table-set-0", "layout-table-set", 0, 0));
    expect(set.kind).toBe("circle");
    // the square's corner region misses the circle, its edge region does not
    expect(depth(set, rect("corner", 140, 140, 20, 20))).toBeLessThanOrEqual(0);
    expect(depth(set, rect("edge", 150, 0, 20, 20))).toBeGreaterThan(1);
    // two round sets 250 cm apart overlap by 295 - 250
    const other = shapeOf(tableSetItem("round"), at("table-set-1", "layout-table-set", 250, 0));
    expect(Math.round(depth(set, other))).toBe(45);
  });

  it("measures a circle whose centre is inside a rectangle", () => {
    const c: Shape = { id: "c", area: "floor", x: 0, z: 0, kind: "circle", w: 100, d: 100 };
    expect(depth(c, rect("r", 0, 0, 400, 400))).toBe(250);
  });

  it("names the worst overlap for one item and lists every item that overlaps", () => {
    const byId = new Map([["box", item("box", 100, 100)]]);
    const shapes = shapesFor([at("a", "box", 0, 0), at("b", "box", 60, 0), at("c", "box", 0, 90), at("x", "missing", 0, 0)], byId);
    const overlaps = findOverlaps(shapes);
    expect(worstFor("a", overlaps)).toEqual({ other: "b", byCm: 40 });
    expect([...overlapIds(overlaps)].sort()).toEqual(["a", "b", "c"]);
    expect(worstFor("x", overlaps)).toBeNull();
  });

  it("finds the nearest free spot, inside the room", () => {
    const moving = rect("m", 0, 0, 100, 100);
    const blocker = rect("b", 0, 0, 200, 200);
    const clamp = (x: number, z: number) => ({ xCm: Math.max(-500, Math.min(500, x)), zCm: Math.max(-500, Math.min(500, z)) });
    const spot = freeSpot(moving, [moving, blocker], clamp)!;
    expect(spot).not.toBeNull();
    expect(depth({ ...moving, x: spot.xCm, z: spot.zCm }, blocker)).toBeLessThanOrEqual(1);
    // nearest: 150 cm out (half of each), give or take the ring step
    expect(Math.hypot(spot.xCm, spot.zCm)).toBeLessThanOrEqual(160);
  });

  it("returns null when the room has no free spot", () => {
    const moving = rect("m", 0, 0, 100, 100);
    const wall = rect("w", 0, 0, 1000, 1000);
    const clamp = (x: number, z: number) => ({ xCm: Math.max(-200, Math.min(200, x)), zCm: Math.max(-200, Math.min(200, z)) });
    expect(freeSpot(moving, [moving, wall], clamp, 50, 400)).toBeNull();
  });
});

describe("table sets around the décor", () => {
  const area = { key: "floor" as const, label: "Floor", minX: -4.25, maxX: 4.25, minZ: -8.25, maxZ: 8.25, y: 0, estimated: true };
  const layout = { tableShape: "round" as const, aisle: true };
  const pelamin = item("pelamin", 360, 260);

  it("keeps the old grid when nothing stands in the way", () => {
    const sets = tablePlacements(layout as never, 80, area);
    expect(sets.map((s) => [s.xCm, s.zCm]).slice(0, 2)).toEqual([[-212, 618], [213, 618]]);
  });

  it("skips the cells where the pelamin stands and says how many sets fit", () => {
    const decor = shapesFor([at("p", "pelamin", 0, 680, { area: "floor" })], new Map([["pelamin", pelamin]]));
    const sets = tablePlacements(layout as never, 60, area, undefined, decor);
    expect(sets.every((s) => s.zCm < 618)).toBe(true);
    const byId = new Map([["pelamin", pelamin], [tableSetItem("round").id, tableSetItem("round")]]);
    expect(findOverlaps(shapesFor([at("p", "pelamin", 0, 680, { area: "floor" }), ...sets], byId))).toEqual([]);
    expect(tableRoom(layout as never, area, undefined, decor)).toBe(6);
    expect(tableRoom(layout as never, area)).toBe(8);
  });

  it("keeps a set the planner moved where it was put", () => {
    const decor = shapesFor([at("p", "pelamin", 0, 680, { area: "floor" })], new Map([["pelamin", pelamin]]));
    const sets = tablePlacements({ ...layout, tablePlacements: [{ xCm: -200, zCm: 100, rotationDeg: 0 }] } as never, 20, area, undefined, decor);
    expect([sets[0].xCm, sets[0].zCm]).toEqual([-200, 100]);
  });
});

describe("standing on another item", () => {
  it("does not count a stand wholly on the pelamin, or a centrepiece wholly on a table set", () => {
    const pelamin = rect("pelamin", 0, 680, 600, 260);
    const stand = rect("stand", -260, 640, 45, 45);
    expect(findOverlaps([pelamin, stand])).toEqual([]);
    const set: Shape = { id: "set", area: "floor", x: 0, z: 0, kind: "circle", w: 295, d: 295 };
    expect(findOverlaps([set, rect("centre", 0, 0, 40, 40)])).toEqual([]);
  });
  it("still counts an item half on, half off", () => {
    const set: Shape = { id: "set", area: "floor", x: 0, z: 0, kind: "circle", w: 295, d: 295 };
    expect(findOverlaps([set, rect("arch", 150, 0, 240, 60)]).length).toBe(1);
  });
});
