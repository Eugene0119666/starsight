import { describe, expect, it } from "vitest";
import {
  DEFAULT_QUAD,
  averageHex,
  floorAndCeilingPoints,
  homography,
  meanColour,
  planParts,
  quadOk,
  rectify,
  roomPlan,
  textureSize,
  wallColour,
  type Quad,
} from "@/lib/room-from-photos";
import { findAreas, fitVenue, hiddenSides, namedSide } from "@/lib/venue-model";

const HALL = { widthCm: 840, lengthCm: 1450, heightCm: 368 };

describe("room plan", () => {
  it("is exactly the measured size, and the venue fit reads it back", () => {
    const plan = roomPlan({ ...HALL, stage: { depthCm: 300, heightCm: 60 } });
    const fit = fitVenue(planParts(plan), HALL.widthCm);
    expect(fit.scale).toBeCloseTo(1, 6);
    expect(fit.size).toEqual(HALL);
    expect(fit.offset.map((v) => Math.abs(v) < 1e-9 ? 0 : v)).toEqual([0, 0, 0]);
  });

  it("names every wall and photo for the cutaway, and the ceiling as roof", () => {
    const plan = roomPlan({ ...HALL, stage: null });
    const parts = planParts(plan);
    const fit = fitVenue(parts, HALL.widthCm);
    const sideOf = (name: string) => fit.sides[parts.findIndex((p) => p.name === name)];
    expect(sideOf("Front wall")).toBe("front");
    expect(sideOf("Rear wall photo")).toBe("rear");
    expect(sideOf("Left wall photo")).toBe("left");
    expect(sideOf("Right wall")).toBe("right");
    expect(sideOf("Roof ceiling")).toBe("roof");
    expect(sideOf("Floor boards")).toBe("keep");
    // camera out past the entrance and above the walls: the entrance wall, its photo and the ceiling step aside
    const hidden = hiddenSides({ x: 0, y: 9, z: 14 }, fit);
    expect([...hidden].sort()).toEqual(["rear", "roof"]);
  });

  it("gives a floor inside the walls, cut short at a stage across the far wall", () => {
    const fit = fitVenue(planParts(roomPlan({ ...HALL, stage: { depthCm: 300, heightCm: 60 } })), HALL.widthCm);
    const floor = fit.areas.find((a) => a.key === "floor")!;
    const stage = fit.areas.find((a) => a.key === "stage")!;
    expect(stage.y).toBeCloseTo(0.6, 6);
    expect(stage.minZ).toBeCloseTo(-7.25 + 0.1, 6);
    expect(stage.maxZ).toBeCloseTo(-7.25 + 0.1 + 3, 6);
    expect(floor.y).toBeCloseTo(0, 6);
    expect(floor.minX).toBeGreaterThanOrEqual(-4.2 + 0.1 - 1e-6);
    expect(floor.maxX).toBeLessThanOrEqual(4.2 - 0.1 + 1e-6);
    expect(floor.minZ).toBeCloseTo(stage.maxZ, 6);
    expect(floor.maxZ).toBeLessThanOrEqual(7.25 - 0.1 + 1e-6);
  });

  it("keeps a stage within sensible limits", () => {
    const tiny = findAreas(planParts(roomPlan({ ...HALL, stage: { depthCm: 5, heightCm: 1 } }))).find((a) => a.key === "stage")!;
    expect(tiny.maxZ - tiny.minZ).toBeCloseTo(0.5, 6);
    expect(tiny.y).toBeCloseTo(0.1, 6);
    const deep = findAreas(planParts(roomPlan({ ...HALL, stage: { depthCm: 5000, heightCm: 900 } }))).find((a) => a.key === "stage")!;
    expect(deep.maxZ - deep.minZ).toBeCloseTo((14.5 - 0.2) * 0.6, 6);
    expect(deep.y).toBeCloseTo(1.5, 6);
  });

  it("lays each photo on the inside of its wall, facing into the room", () => {
    const { photos } = roomPlan({ ...HALL, stage: null });
    for (const p of photos) {
      expect(namedSide(p.name)).toBe(p.wall);
      // the plane's normal (0,0,1) turned by rotY must point at the middle of the room
      const normal = [Math.sin(p.rotY), Math.cos(p.rotY)];
      const toMiddle = [-p.center[0], -p.center[2]];
      expect(normal[0] * toMiddle[0] + normal[1] * toMiddle[1]).toBeGreaterThan(0);
      expect(p.height).toBeCloseTo(3.68, 6);
    }
    expect(photos.find((p) => p.wall === "front")!.width).toBeCloseTo(8.2, 6);
    expect(photos.find((p) => p.wall === "left")!.width).toBeCloseTo(14.3, 6);
  });
});

describe("straightening a wall photo", () => {
  const trapezoid: Quad = [
    [0.1, 0.9],
    [0.9, 0.8],
    [0.75, 0.2],
    [0.2, 0.1],
  ];

  it("sends the square's corners to the marked corners", () => {
    for (const q of [DEFAULT_QUAD, trapezoid]) {
      const map = homography(q);
      const near = (a: number[], b: number[]) => a.forEach((v, k) => expect(v).toBeCloseTo(b[k], 9));
      near(map(0, 0), q[3]);
      near(map(1, 0), q[2]);
      near(map(1, 1), q[1]);
      near(map(0, 1), q[0]);
    }
  });

  it("is a true perspective map: the middle of the wall lands where the corner diagonals cross", () => {
    const [bl, br, tr, tl] = trapezoid;
    // tl→br and tr→bl, solved for the crossing point
    const d1 = [br[0] - tl[0], br[1] - tl[1]];
    const d2 = [bl[0] - tr[0], bl[1] - tr[1]];
    const den = d1[0] * d2[1] - d1[1] * d2[0];
    const t = ((tr[0] - tl[0]) * d2[1] - (tr[1] - tl[1]) * d2[0]) / den;
    const cross = [tl[0] + d1[0] * t, tl[1] + d1[1] * t];
    const mid = homography(trapezoid)(0.5, 0.5);
    expect(mid[0]).toBeCloseTo(cross[0], 9);
    expect(mid[1]).toBeCloseTo(cross[1], 9);
  });

  it("accepts corners in order and refuses crossed or tiny ones", () => {
    expect(quadOk(DEFAULT_QUAD)).toBe(true);
    expect(quadOk(trapezoid)).toBe(true);
    expect(quadOk([trapezoid[1], trapezoid[0], trapezoid[2], trapezoid[3]])).toBe(false);
    expect(quadOk([[0.5, 0.52], [0.52, 0.52], [0.52, 0.5], [0.5, 0.5]])).toBe(false);
  });

  it("straightens a wall seen at an angle back into its four quarters", () => {
    // a photo whose marked wall has four coloured quarters, drawn through the same perspective map
    const W = 240;
    const H = 180;
    const colours = [
      [200, 30, 30],
      [30, 200, 30],
      [30, 30, 200],
      [220, 220, 40],
    ];
    const map = homography(trapezoid);
    const rgba = new Uint8ClampedArray(W * H * 4).fill(0);
    for (let j = 0; j < 400; j++)
      for (let i = 0; i < 400; i++) {
        const u = (i + 0.5) / 400;
        const v = (j + 0.5) / 400;
        const [x, y] = map(u, v);
        const p = (Math.floor(y * H) * W + Math.floor(x * W)) * 4;
        const c = colours[(v < 0.5 ? 0 : 2) + (u < 0.5 ? 0 : 1)];
        rgba.set([...c, 255], p);
      }
    const out = rectify(rgba, W, H, trapezoid, 40, 30);
    const at = (i: number, j: number) => Array.from(out.slice((j * 40 + i) * 4, (j * 40 + i) * 4 + 3));
    const close = (got: number[], want: number[]) => got.forEach((v, k) => expect(Math.abs(v - want[k])).toBeLessThan(40));
    close(at(8, 6), colours[0]);
    close(at(32, 6), colours[1]);
    close(at(8, 24), colours[2]);
    close(at(32, 24), colours[3]);
  });

  it("fills what falls outside the photo", () => {
    const rgba = new Uint8ClampedArray(10 * 10 * 4).fill(255);
    const out = rectify(rgba, 10, 10, [[-1, 2], [2, 2], [2, -1], [-1, -1]], 9, 9, [1, 2, 3]);
    expect(Array.from(out.slice(0, 4))).toEqual([1, 2, 3, 255]);
    expect(Array.from(out.slice((4 * 9 + 4) * 4, (4 * 9 + 4) * 4 + 4))).toEqual([255, 255, 255, 255]);
  });
});

describe("colours and sizes", () => {
  // top half white (ceiling), a grey band (wall), bottom brown (floor)
  const W = 20;
  const H = 20;
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) rgba.set(y < 4 ? [250, 250, 250, 255] : y < 16 ? [128, 128, 128, 255] : [120, 80, 40, 255], (y * W + x) * 4);
  const q: Quad = [
    [0, 0.8],
    [1, 0.8],
    [1, 0.2],
    [0, 0.2],
  ];

  it("reads the wall, floor and ceiling colours around the marked wall", () => {
    expect(wallColour(rgba, W, H, q)).toBe("#808080");
    const { floor, ceiling } = floorAndCeilingPoints(q);
    expect(meanColour(rgba, W, H, floor)).toBe("#785028");
    expect(meanColour(rgba, W, H, ceiling)).toBe("#fafafa");
    expect(meanColour(rgba, W, H, [[2, 2]])).toBeNull();
  });

  it("averages colours and skips missing ones", () => {
    expect(averageHex(["#000000", "#ffffff", null])).toBe("#808080");
    expect(averageHex([])).toBeNull();
  });

  it("sizes the straightened picture to the wall's shape", () => {
    expect(textureSize(8.2, 3.68, 1024)).toEqual({ w: 1024, h: 460 });
    expect(textureSize(3, 6, 512)).toEqual({ w: 256, h: 512 });
  });
});
