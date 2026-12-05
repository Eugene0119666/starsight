import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SAMPLE_HALL, areaCentre, areaFor, clampToArea, findAreas, fitVenue, hiddenSides, namedArea, namedSide, normName, venueDeviation, type Part, type Vec3 } from "@/lib/venue-model";

/** Parts of a GLB as the viewer sees them: each mesh node's name and world bounding box, read from the file's JSON. */
function glbParts(path: string): Part[] {
  const buf = readFileSync(path);
  const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString()) as {
    nodes: { name?: string; mesh?: number; children?: number[]; translation?: Vec3; rotation?: number[]; scale?: Vec3; matrix?: number[] }[];
    meshes: { primitives: { attributes: { POSITION: number } }[] }[];
    accessors: { min: Vec3; max: Vec3 }[];
    scenes: { nodes: number[] }[];
    scene?: number;
  };
  const mul = (a: number[], b: number[]) => {
    const o = new Array(16).fill(0);
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return o;
  };
  const local = (n: (typeof json.nodes)[number]) => {
    if (n.matrix) return n.matrix;
    const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
    const [sx, sy, sz] = n.scale ?? [1, 1, 1];
    const [tx, ty, tz] = n.translation ?? [0, 0, 0];
    return [
      (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
      2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
      2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
      tx, ty, tz, 1,
    ];
  };
  const out: Part[] = [];
  const visit = (i: number, parent: number[]) => {
    const n = json.nodes[i];
    const m = mul(parent, local(n));
    if (n.mesh !== undefined) {
      const min: Vec3 = [Infinity, Infinity, Infinity];
      const max: Vec3 = [-Infinity, -Infinity, -Infinity];
      for (const p of json.meshes[n.mesh].primitives) {
        const a = json.accessors[p.attributes.POSITION];
        for (let c = 0; c < 8; c++) {
          const v = [c & 1 ? a.max[0] : a.min[0], c & 2 ? a.max[1] : a.min[1], c & 4 ? a.max[2] : a.min[2]];
          for (let k = 0; k < 3; k++) {
            const t = m[k] * v[0] + m[4 + k] * v[1] + m[8 + k] * v[2] + m[12 + k];
            min[k] = Math.min(min[k], t);
            max[k] = Math.max(max[k], t);
          }
        }
      }
      // GLTFLoader turns spaces in names into underscores; do the same so the test sees what the viewer sees
      out.push({ name: (n.name ?? "").replace(/\s/g, "_"), min, max });
    }
    for (const c of n.children ?? []) visit(c, m);
  };
  for (const r of json.scenes[json.scene ?? 0].nodes) visit(r, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  return out;
}

const box = (name: string, min: Vec3, max: Vec3): Part => ({ name, min, max });

describe("venue part names", () => {
  it("reads sides and areas from names, with underscores or spaces", () => {
    expect(normName("Front_wall_left_outer_pier_011")).toBe("front wall left outer pier 011");
    expect(namedSide("Front_wall_left_outer_pier_011")).toBe("front");
    expect(namedSide("Back wall plaster")).toBe("rear");
    expect(namedSide("Roof_ridge_beam")).toBe("roof");
    expect(namedSide("Far left window timber sash")).toBeNull();
    expect(namedArea("Floor_maple_boards_000")).toBe("floor");
    expect(namedArea("Stage raised timber platform")).toBe("stage");
    expect(namedArea("Central lawn grass")).toBe("lawn");
    expect(namedArea("Floor left court sideline")).toBeNull();
    expect(namedArea("Stage step")).toBeNull();
  });

  it("lets the widest part set an area's height, so a hung speaker does not lift the stage", () => {
    const areas = findAreas([
      box("Stage platform", [-2, 0, -7], [2, 0.6, -6]),
      box("Stage loudspeaker", [-3, 2.5, -7], [-2.4, 3.2, -6.4]),
      box("Stage platform extension", [2, 0, -7], [3, 0.62, -6]),
    ]);
    expect(areas).toHaveLength(1);
    expect(areas[0]).toMatchObject({ key: "stage", y: 0.6, minX: -2, maxX: 3 });
  });
});

describe("the sample hall", () => {
  const parts = glbParts(`public${SAMPLE_HALL.url}`);
  const fit = fitVenue(parts, SAMPLE_HALL.space.widthCm);
  const sideOf = (name: string) => fit.sides[parts.findIndex((p) => normName(p.name) === name.toLowerCase())];

  it("keeps its real size at its measured width, with the floor top at 0", () => {
    expect(fit.scale).toBeCloseTo(1, 6);
    expect(fit.size).toEqual({ widthCm: 840, lengthCm: 1450, heightCm: 368 });
    expect(fit.bounds.min[1]).toBeCloseTo(-0.18, 3);
    expect(fit.offset[1]).toBeCloseTo(0, 3);
    expect(fit.eaves).toBeCloseTo(3.68, 3);
    expect(venueDeviation(fit, SAMPLE_HALL.space)).toEqual({ lengthCm: 0, heightCm: 0 });
  });

  it("scales by width and reports how far length and height are off", () => {
    const small = fitVenue(parts, 420);
    expect(small.scale).toBeCloseTo(0.5, 6);
    expect(small.size).toEqual({ widthCm: 420, lengthCm: 725, heightCm: 184 });
    expect(venueDeviation(small, { depthCm: 700, heightCm: 200 })).toEqual({ lengthCm: 25, heightCm: -16 });
  });

  it("finds the floor inside the walls and in front of the stage, and the stage at its height", () => {
    const floor = areaFor(fit.areas, "floor")!;
    const stage = areaFor(fit.areas, "stage")!;
    expect(fit.areas.map((a) => a.key)).toEqual(["floor", "stage"]);
    expect(floor.y).toBeCloseTo(0, 3);
    expect(floor.minX).toBeCloseTo(-3.918, 2);
    expect(floor.maxX).toBeCloseTo(3.912, 2);
    expect(floor.minZ).toBeCloseTo(-6.29, 2); // stops at the stage
    expect(floor.maxZ).toBeCloseTo(6.964, 2);
    expect(stage.y).toBeCloseTo(0.63, 3);
    expect(stage.minX).toBeCloseTo(-2.4, 3);
    expect(stage.maxX).toBeCloseTo(2.4, 3);
  });

  it("sorts the parts by side, windows with their wall and lights with the roof", () => {
    expect(sideOf("Front wall left outer pier 011")).toBe("front");
    expect(sideOf("Rear wall plaster infill 064")).toBe("rear");
    expect(sideOf("Right wall center section 059")).toBe("right");
    expect(sideOf("Roof ridge beam 070")).toBe("roof");
    expect(sideOf("Far left window timber sash 047")).toBe("left");
    expect(sideOf("Near left window side drape 054")).toBe("left");
    expect(sideOf("Hall left fluorescent batten 084")).toBe("roof");
    expect(sideOf("Stage spotlight center 090")).toBe("roof");
    expect(sideOf("Low heater below far window 055")).toBe("keep");
    expect(sideOf("Stage raised timber platform 022")).toBe("keep");
    expect(sideOf("Side table pale rectangular top 092")).toBe("keep");
  });

  it("opens the walls facing the camera and lifts the roof from above", () => {
    expect([...hiddenSides({ x: 0, y: 1.6, z: 3 }, fit)]).toEqual([]);
    expect([...hiddenSides({ x: 2, y: 9, z: 12 }, fit)].sort()).toEqual(["rear", "roof"]);
    expect([...hiddenSides({ x: -9, y: 2, z: -9 }, fit)].sort()).toEqual(["front", "left"]);
  });
});

describe("models without names", () => {
  it("guesses most of the room as the floor and hides nothing by side", () => {
    const fit = fitVenue([box("mesh_0", [-1, 0, -2], [1, 1.5, 2])], 600);
    expect(fit.scale).toBeCloseTo(3, 6);
    expect(fit.size).toEqual({ widthCm: 600, lengthCm: 1200, heightCm: 450 });
    expect(fit.areas).toHaveLength(1);
    expect(fit.areas[0]).toMatchObject({ key: "floor", estimated: true, y: 0 });
    expect(fit.areas[0].maxX).toBeCloseTo(2.76, 3);
    expect(fit.sides).toEqual(["keep"]);
  });

  it("refuses a flat or empty model", () => {
    expect(() => fitVenue([], 500)).toThrow();
    expect(() => fitVenue([box("plane", [-1, 0, -1], [1, 0, 1])], 500)).toThrow();
  });
});

describe("placing on an area", () => {
  const stage = { key: "stage" as const, label: "Stage", minX: -2.4, maxX: 2.4, minZ: -7.25, maxZ: -6.29, y: 0.63, estimated: false };

  it("keeps an item's footprint on the area, with placement z towards the back", () => {
    expect(areaCentre(stage)).toEqual({ xCm: 0, zCm: 677 });
    expect(clampToArea({ w: 100, d: 50 }, stage, { xCm: 0, zCm: 0 })).toEqual({ xCm: 0, zCm: 654 });
    expect(clampToArea({ w: 100, d: 50 }, stage, { xCm: 500, zCm: 900 })).toEqual({ xCm: 190, zCm: 700 });
  });

  it("centres an item bigger than the area", () => {
    expect(clampToArea({ w: 600, d: 50 }, stage, { xCm: 100, zCm: 680 }).xCm).toBe(0);
  });
});
