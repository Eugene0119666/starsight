import { describe, expect, it } from "vitest";
import { COURT, FLOWER_GARDEN, VILLAGE_HALL, bayCount, bedSide, courtLines, gardenLayout, kitOf, kitParts, kitSpace, lawnOval, outsideLawn, roofRiseCm } from "@/lib/venue-kit";

const hall = kitSpace(VILLAGE_HALL);

describe("kitOf", () => {
  it("gives a room its kit and nothing to other spaces", () => {
    expect(kitOf(hall)?.id).toBe("village-hall");
    expect(kitOf(kitSpace(FLOWER_GARDEN))?.type).toBe("garden");
    expect(kitOf({ kind: "room" })).toBeNull();
    expect(kitOf({ kind: "room", kit: null })).toBeNull();
    expect(kitOf({ kind: "stage", kit: "village-hall" })).toBeNull();
  });
});

describe("kitParts", () => {
  const parts = kitParts(VILLAGE_HALL, hall);
  const of = (el: string) => parts.filter((p) => p.element === el);

  it("closes the back of the room with the stage end, wall to wall and up to the ridge", () => {
    const [stage] = of("stage-end");
    expect(of("stage-end").length).toBe(1);
    expect(stage).toMatchObject({ xCm: 0, yCm: 0, zCm: 825, widthCm: 850, heightCm: 320 + roofRiseCm(VILLAGE_HALL, hall), fit: "stretch", anchor: "front" });
  });

  it("puts a truss between every pair of bays, on top of the walls, spanning the room", () => {
    expect(bayCount(VILLAGE_HALL, hall)).toBe(5);
    expect(of("truss").map((t) => t.zCm)).toEqual([-495, -165, 165, 495]);
    for (const t of of("truss")) expect(t).toMatchObject({ yCm: 320, widthCm: 850, heightCm: 298, fit: "stretch" });
  });

  it("puts one window in each bay on the left wall, facing into the room, below the top of the wall", () => {
    const w = of("window");
    expect(w.map((x) => x.zCm)).toEqual([-660, -330, 0, 330, 660]);
    for (const x of w) {
      expect(x).toMatchObject({ xCm: -425, rotationDeg: 270, fit: "height", anchor: "back" });
      expect(x.yCm + x.heightCm).toBeLessThan(320);
    }
  });

  it("keeps the whole floor free: nothing stands inside the room below the top of the walls", () => {
    for (const p of parts) {
      const onEdge = Math.abs(p.xCm) === 425 || p.zCm === 825;
      expect(onEdge || p.yCm >= 320).toBe(true);
    }
  });

  it("follows the measured room when the planner changes it", () => {
    const small = kitParts(VILLAGE_HALL, { widthCm: 600, depthCm: 700, heightCm: 300 });
    expect(small.filter((p) => p.element === "truss").map((t) => t.zCm)).toEqual([0]);
    expect(small.find((p) => p.element === "stage-end")).toMatchObject({ zCm: 350, widthCm: 600, heightCm: 510 });
    // a wall too low for a window gets none
    expect(kitParts(VILLAGE_HALL, { widthCm: 600, depthCm: 700, heightCm: 200 }).some((p) => p.element === "window")).toBe(false);
    // a short room is one bay: no truss inside it
    expect(kitParts(VILLAGE_HALL, { widthCm: 600, depthCm: 300, heightCm: 300 }).some((p) => p.element === "truss")).toBe(false);
  });
});

describe("courtLines", () => {
  const lines = courtLines(hall);

  it("draws the badminton court at its real size, centred, inside the floor", () => {
    expect(lines.length).toBe(12);
    const minX = Math.min(...lines.map((l) => l.xCm - l.wCm / 2));
    const maxX = Math.max(...lines.map((l) => l.xCm + l.wCm / 2));
    const minZ = Math.min(...lines.map((l) => l.zCm - l.dCm / 2));
    const maxZ = Math.max(...lines.map((l) => l.zCm + l.dCm / 2));
    expect([maxX - minX, maxZ - minZ]).toEqual([COURT.widthCm, COURT.lengthCm]);
    expect([minX + maxX, minZ + maxZ]).toEqual([0, 0]);
    expect(maxX).toBeLessThan(hall.widthCm / 2);
    expect(maxZ).toBeLessThan(hall.depthCm / 2);
  });

  it("has the service lines where the laws put them", () => {
    const across = lines.filter((l) => l.wCm === COURT.widthCm).map((l) => l.zCm).sort((a, b) => a - b);
    // back lines, doubles long service lines (76 cm in), short service lines (198 cm from the net)
    expect(across).toEqual([-668, -592, -198, 198, 592, 668]);
    const centre = lines.filter((l) => l.xCm === 0 && l.wCm === COURT.lineCm);
    expect(centre.map((l) => [l.zCm - l.dCm / 2, l.zCm + l.dCm / 2])).toEqual([
      [-670, -198],
      [198, 670],
    ]);
  });

  it("draws no court in a room too small for one", () => {
    expect(courtLines({ widthCm: 600, depthCm: 1650 })).toEqual([]);
    expect(courtLines({ widthCm: 850, depthCm: 1200 })).toEqual([]);
  });
});

describe("gardenLayout", () => {
  const garden = kitSpace(FLOWER_GARDEN);
  const layout = gardenLayout(FLOWER_GARDEN, garden);
  const { oval } = layout;

  it("makes a lawn that holds the whole measured area", () => {
    for (const [x, z] of [
      [garden.widthCm / 2, garden.depthCm / 2],
      [-garden.widthCm / 2, -garden.depthCm / 2],
      [garden.widthCm / 2, -garden.depthCm / 2],
    ])
      expect(outsideLawn(oval, x, z)).toBeLessThan(0);
    expect(lawnOval({ widthCm: 1000, depthCm: 600 }).rxCm).toBeGreaterThan(lawnOval({ widthCm: 1000, depthCm: 600 }).rzCm);
  });

  it("keeps every plant and stone off the lawn, so items on the measured area never stand in a flower bed", () => {
    expect(layout.plants.length).toBeGreaterThan(100);
    for (const p of layout.plants) expect(outsideLawn(oval, p.xCm, p.zCm)).toBeGreaterThan(0);
    expect(layout.stones.length).toBeGreaterThan(3);
    for (const s of layout.stones) expect(outsideLawn(oval, s.xCm, s.zCm)).toBeGreaterThan(0);
  });

  it("leaves the front open: only low flowers between the guests and the lawn", () => {
    const front = layout.plants.filter((p) => p.zCm < 0 && Math.abs(p.xCm) < oval.rxCm * 0.6);
    expect(front.length).toBeGreaterThan(0);
    for (const p of front) expect(p.hCm).toBeLessThan(100);
  });

  it("puts trees and shrubs behind and beside the lawn, and clears the path", () => {
    const tall = layout.plants.filter((p) => p.kind !== "flower");
    expect(tall.some((p) => p.kind === "tree")).toBe(true);
    expect(tall.some((p) => p.kind === "shrub")).toBe(true);
    for (const p of layout.plants) for (const s of layout.stones) expect(Math.hypot(p.xCm - s.xCm, p.zCm - s.zCm)).toBeGreaterThan(40);
  });

  it("has every kind of plant in the photo: azaleas, spikes, foliage, rhododendrons, hedges and the trees", () => {
    const kinds = new Set(layout.plants.map((p) => p.kind));
    for (const k of ["flower", "spike", "foliage", "shrub", "hedge", "tree", "conifer", "maple"]) expect(kinds.has(k as never)).toBe(true);
  });

  it("runs the flagstone path along the lawn's right side, with its edges matched point for point", () => {
    const right = layout.stones.filter((s) => s.xCm > 0).length;
    expect(right / layout.stones.length).toBeGreaterThan(0.8);
    expect(layout.path.inner.length).toBe(layout.path.outer.length);
    expect(layout.bed.inner.length).toBe(layout.bed.outer.length);
    for (const s of layout.stones) expect(s.wCm).toBeGreaterThan(30);
  });

  it("names the bed round the lawn by angle", () => {
    expect(bedSide(-Math.PI / 2)).toBe("front");
    expect(bedSide(Math.PI / 2)).toBe("back");
    expect(bedSide(0)).toBe("right");
    expect(bedSide(Math.PI)).toBe("left");
  });

  it("gives the same garden for the same space, and more flowers round a bigger lawn", () => {
    expect(gardenLayout(FLOWER_GARDEN, garden)).toEqual(layout);
    const big = gardenLayout(FLOWER_GARDEN, { widthCm: 2000, depthCm: 1400 });
    const count = (l: typeof layout) => l.plants.filter((p) => p.kind === "flower").length;
    expect(count(big)).toBeGreaterThan(count(layout));
  });
});
