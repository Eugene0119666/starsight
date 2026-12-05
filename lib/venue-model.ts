import type { Space } from "./types";

/**
 * A whole venue as one GLB, from Jinyang's scene editor (scene-editor/editor.html), ported to the dashboard.
 *
 * - The model is scaled so its width matches the measured width, centred, and set so the floor's top is at y = 0.
 *   Its length and height then come from the model; the report says how far they are from the typed sizes.
 * - Parts are sorted by side from their names ("Front wall …", "Rear wall …", "Left wall …", "Right wall …", "Roof …"),
 *   so the walls facing the camera and the roof can step aside (cutaway). Unnamed parts set in a wall (windows,
 *   drapes) go with that wall, and unnamed parts above the walls (trusses, lights) go with the roof.
 * - Layout areas (floor, stage, lawn) come from part names and shapes. Items placed on an area stand on its top and
 *   stay inside it.
 *
 * This file is pure (no three.js, no browser) so it can be tested. Coordinates are scene metres: x to the right,
 * y up, z towards the guests. The front of the venue (the stage end, Jinyang's "Front wall") is at −z, which is
 * StarSight's back wall.
 */

export type Vec3 = [number, number, number];

/** One mesh of the model: its name and its bounding box. */
export interface Part {
  name: string;
  min: Vec3;
  max: Vec3;
}

export type Side = "front" | "rear" | "left" | "right" | "roof" | "keep";
export type AreaKey = "floor" | "stage" | "lawn";

/** A flat area items can stand on, in scene metres. */
export interface Area {
  key: AreaKey;
  label: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Height of its top. */
  y: number;
  /** True when no part was named for it and the area is a guess (most of the room). */
  estimated: boolean;
}

export interface VenueFit {
  /** Model units to metres. */
  scale: number;
  /** Scene position = model position × scale + offset. */
  offset: Vec3;
  /** The scaled model, in scene metres. */
  bounds: { min: Vec3; max: Vec3 };
  /** Top of the side walls, in scene metres: the roof steps aside once the camera is above it. */
  eaves: number;
  /** The side of each part, in the order given. */
  sides: Side[];
  areas: Area[];
  /** The model at this scale. Height is the wall height when the walls are named, else the whole model. */
  size: { widthCm: number; lengthCm: number; heightCm: number };
}

/** The hall that comes with Jinyang's editor: a village hall with a stage, 8.4 × 14.5 m, walls 3.68 m high. */
export const SAMPLE_HALL = {
  url: "/models/sample-hall.glb",
  name: "Sample village hall",
  space: { widthCm: 840, depthCm: 1450, heightCm: 368 },
} as const;

/** The venue model a space is drawn with, or null. Only rooms have one. */
export const venueModelOf = (space: Pick<Space, "kind" | "venueModel">): string | null => (space.kind === "room" && space.venueModel ? space.venueModel : null);

const AREA_LABEL: Record<AreaKey, string> = { lawn: "Lawn", floor: "Floor", stage: "Stage" };
/** Order the areas are offered in, as in the editor: lawn, floor, then stage. */
const AREA_ORDER: AreaKey[] = ["lawn", "floor", "stage"];

/** Parts that are never an area to stand on, even when named after one ("Floor court sideline", "Stage step"). */
const NOT_AREA = /flower|planter|wall|edge|border|trim|rug|line|step|leg|tile grout/;
const LAWN = /lawn|grass|turf|草坪|草地/;
const STAGE = /stage|platform|deck|podium|舞台|平台/;
const FLOOR = /floor|ground|pavement|地板|地面/;

/** Smallest area, each way, in metres. */
const MIN_AREA = 0.45;
/** Parts whose top is within this of the main part's top join its area (boards laid in pieces). */
const SAME_TOP = 0.05;
/** An unnamed part this close to the outside of the model, and off the floor, is set in that wall. */
const IN_WALL = 0.3;

/** Names as loaders give them: GLTFLoader turns spaces into underscores. */
export const normName = (name: string) => name.replace(/_+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();

/** The side a part's name gives it, or null. */
export function namedSide(name: string): Side | null {
  const n = normName(name);
  const wall = /^(front|rear|back|left|right) wall\b/.exec(n);
  if (wall) return wall[1] === "back" ? "rear" : (wall[1] as Side);
  if (/^(roof|ceiling)\b/.test(n)) return "roof";
  return null;
}

/** The area a part's name points to, or null. Lawn wins over stage, stage over floor. */
export function namedArea(name: string): AreaKey | null {
  const n = normName(name);
  if (NOT_AREA.test(n)) return null;
  return LAWN.test(n) ? "lawn" : STAGE.test(n) ? "stage" : FLOOR.test(n) ? "floor" : null;
}

/**
 * Areas from the parts (scene metres). Each named part must be at least 45 cm each way and flat (no taller than half
 * its smaller side, or 1.1 m). Per area, the part with the largest footprint sets the height, and parts with the same
 * top join it, so a speaker hung on the stage wall does not lift the stage.
 */
export function findAreas(parts: Part[]): Area[] {
  const best = new Map<AreaKey, Part[]>();
  for (const p of parts) {
    const key = namedArea(p.name);
    if (!key) continue;
    const w = p.max[0] - p.min[0];
    const d = p.max[2] - p.min[2];
    const h = p.max[1] - p.min[1];
    if (w < MIN_AREA || d < MIN_AREA || h > Math.max(1.1, Math.min(w, d) * 0.5)) continue;
    best.set(key, [...(best.get(key) ?? []), p]);
  }
  const areas: Area[] = [];
  for (const key of AREA_ORDER) {
    const list = best.get(key);
    if (!list) continue;
    const foot = (p: Part) => (p.max[0] - p.min[0]) * (p.max[2] - p.min[2]);
    const main = list.reduce((a, b) => (foot(b) > foot(a) ? b : a));
    const top = main.max[1];
    const same = list.filter((p) => Math.abs(p.max[1] - top) <= SAME_TOP);
    areas.push({
      key,
      label: AREA_LABEL[key],
      minX: Math.min(...same.map((p) => p.min[0])),
      maxX: Math.max(...same.map((p) => p.max[0])),
      minZ: Math.min(...same.map((p) => p.min[2])),
      maxZ: Math.max(...same.map((p) => p.max[2])),
      y: top,
      estimated: false,
    });
  }
  return areas;
}

/** Sides for every part: the name first, then unnamed parts above the walls (roof) or set in a wall. */
function sortSides(parts: Part[], bounds: { min: Vec3; max: Vec3 }): { sides: Side[]; eaves: number | null } {
  const named = parts.map((p) => namedSide(p.name));
  const tops = (want: Side[]) => parts.filter((_, i) => want.includes(named[i] as Side)).map((p) => p.max[1]);
  const sideTops = tops(["left", "right"]);
  const endTops = tops(["front", "rear"]);
  // gable ends reach the ridge, so the side walls give the eaves; with only end walls, the lowest end wall top
  const eaves = sideTops.length ? Math.max(...sideTops) : endTops.length ? Math.min(...endTops) : null;
  const { min, max } = bounds;
  const sides = parts.map((p, i): Side => {
    const s = named[i];
    if (s) return s;
    if (eaves !== null && p.min[1] >= eaves - 0.05) return "roof";
    if (p.min[1] <= 0.05) return "keep"; // stands on the floor: furniture, a heater, the stage
    const gaps: [Side, number][] = [
      ["left", p.max[0] - min[0]],
      ["right", max[0] - p.min[0]],
      ["front", p.max[2] - min[2]],
      ["rear", max[2] - p.min[2]],
    ];
    const near = gaps.filter(([, g]) => g <= IN_WALL).sort((a, b) => a[1] - b[1])[0];
    return near ? near[0] : "keep";
  });
  return { sides, eaves };
}

/** Pull the floor in from the walls, and off a stage that runs across one end. */
function trimFloor(area: Area, parts: Part[], sides: Side[], stage: Area | undefined): Area {
  const a = { ...area };
  // the inside face of each named wall that reaches the floor
  const low = parts.map((p, i) => ({ p, s: sides[i] })).filter(({ p, s }) => p.min[1] < 0.3 && namedSide(p.name) === s);
  const faces = (s: Side, pick: (p: Part) => number, inner: (vals: number[]) => number) => {
    const vals = low.filter((x) => x.s === s).map((x) => pick(x.p));
    return vals.length ? inner(vals) : null;
  };
  const left = faces("left", (p) => p.max[0], (v) => Math.max(...v));
  const right = faces("right", (p) => p.min[0], (v) => Math.min(...v));
  const front = faces("front", (p) => p.max[2], (v) => Math.max(...v));
  const rear = faces("rear", (p) => p.min[2], (v) => Math.min(...v));
  if (left !== null && left > a.minX && left < a.maxX) a.minX = left;
  if (right !== null && right < a.maxX && right > a.minX) a.maxX = right;
  if (front !== null && front > a.minZ && front < a.maxZ) a.minZ = front;
  if (rear !== null && rear < a.maxZ && rear > a.minZ) a.maxZ = rear;

  if (stage && stage.y > a.y + 0.1) {
    const overlap = (lo1: number, hi1: number, lo2: number, hi2: number) => Math.max(0, Math.min(hi1, hi2) - Math.max(lo1, lo2));
    const across = overlap(a.minX, a.maxX, stage.minX, stage.maxX) / (a.maxX - a.minX);
    const along = overlap(a.minZ, a.maxZ, stage.minZ, stage.maxZ) / (a.maxZ - a.minZ);
    const cut = { ...a };
    if (across >= 0.5 && stage.minZ - a.minZ < 0.5) cut.minZ = Math.max(a.minZ, stage.maxZ);
    else if (across >= 0.5 && a.maxZ - stage.maxZ < 0.5) cut.maxZ = Math.min(a.maxZ, stage.minZ);
    else if (along >= 0.5 && stage.minX - a.minX < 0.5) cut.minX = Math.max(a.minX, stage.maxX);
    else if (along >= 0.5 && a.maxX - stage.maxX < 0.5) cut.maxX = Math.min(a.maxX, stage.minX);
    if (cut.maxX - cut.minX >= MIN_AREA && cut.maxZ - cut.minZ >= MIN_AREA) return cut;
  }
  return a;
}

/**
 * Fit a venue model to the measured width. Parts are in the model's own units, as loaded. Throws when the model is
 * empty or flat.
 */
export function fitVenue(parts: Part[], widthCm: number): VenueFit {
  if (!parts.length) throw new Error("The model has no shapes to show.");
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of parts)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], p.min[k]);
      hi[k] = Math.max(hi[k], p.max[k]);
    }
  const ext = hi.map((v, k) => v - lo[k]);
  if (!ext.every((v) => Number.isFinite(v) && v > 0.01)) throw new Error("The model needs a floor and walls: it is flat or empty in one direction.");
  const scale = widthCm > 0 ? widthCm / 100 / ext[0] : 1;
  const cx = (lo[0] + hi[0]) / 2;
  const cz = (lo[2] + hi[2]) / 2;
  const at = (v: Vec3, dy: number): Vec3 => [(v[0] - cx) * scale, (v[1] - lo[1]) * scale - dy, (v[2] - cz) * scale];

  // first with the bottom of the model at 0, then lifted so the floor's top is at 0
  let scene = parts.map((p) => ({ name: p.name, min: at(p.min, 0), max: at(p.max, 0) }));
  const raw = findAreas(scene);
  const ground = raw.find((a) => a.key === "floor") ?? raw.find((a) => a.key === "lawn");
  const dy = ground?.y ?? 0;
  if (dy) scene = scene.map((p) => ({ ...p, min: [p.min[0], p.min[1] - dy, p.min[2]], max: [p.max[0], p.max[1] - dy, p.max[2]] }));
  const bounds = { min: at(lo, dy), max: at(hi, dy) };

  const { sides, eaves } = sortSides(scene, bounds);
  const stage = raw.find((a) => a.key === "stage");
  let areas = raw.map((a) => ({ ...a, y: a.y - dy }));
  areas = areas.map((a) => (a.key === "stage" ? a : trimFloor(a, scene, sides, stage && { ...stage, y: stage.y - dy })));
  if (!areas.some((a) => a.key !== "stage")) {
    // nothing named for the ground: most of the room, as the editor does
    const [x0, , z0] = bounds.min;
    const [x1, , z1] = bounds.max;
    const w = (x1 - x0) * 0.46;
    const d = (z1 - z0) * 0.46;
    const mx = (x0 + x1) / 2;
    const mz = (z0 + z1) / 2;
    areas = [{ key: "floor", label: "Floor (estimated)", minX: mx - w, maxX: mx + w, minZ: mz - d, maxZ: mz + d, y: 0, estimated: true }, ...areas];
  }

  const round = (n: number) => Math.round(n * 1000) / 1000;
  const cm = (m: number) => Math.round(m * 100);
  return {
    scale,
    offset: [round(-cx * scale), round(-lo[1] * scale - dy), round(-cz * scale)],
    bounds,
    eaves: eaves ?? bounds.max[1],
    sides,
    areas,
    size: { widthCm: cm(ext[0] * scale), lengthCm: cm(ext[2] * scale), heightCm: cm(eaves ?? bounds.max[1]) },
  };
}

/** How far the model is from the typed sizes, in cm (positive = the model is bigger). */
export function venueDeviation(fit: Pick<VenueFit, "size">, space: Pick<Space, "depthCm" | "heightCm">) {
  return { lengthCm: fit.size.lengthCm - space.depthCm, heightCm: fit.size.heightCm - space.heightCm };
}

/** Sides to hide for a camera at this position: the walls between it and the room, and the roof once it is above the walls. */
export function hiddenSides(eye: { x: number; y: number; z: number }, fit: Pick<VenueFit, "bounds" | "eaves">): Set<Side> {
  const { min, max } = fit.bounds;
  const out = new Set<Side>();
  if (eye.y > fit.eaves) out.add("roof");
  if (eye.x < min[0]) out.add("left");
  if (eye.x > max[0]) out.add("right");
  if (eye.z < min[2]) out.add("front");
  if (eye.z > max[2]) out.add("rear");
  return out;
}

/** The area with this key, else the first one. */
export const areaFor = (areas: Area[], key: string | null | undefined): Area | null => areas.find((a) => a.key === key) ?? areas[0] ?? null;

/** Centre of an area in placement cm (x to the right, z towards the back). */
export const areaCentre = (a: Area) => ({ xCm: Math.round(((a.minX + a.maxX) / 2) * 100), zCm: Math.round((-(a.minZ + a.maxZ) / 2) * 100) });

/**
 * Keep a footprint (cm) inside an area. Placement z points to the back, scene z to the guests, so the area's z range
 * flips. When the item is bigger than the area it sits in the middle.
 */
export function clampToArea(fp: { w: number; d: number }, a: Area, pos: { xCm: number; zCm: number }): { xCm: number; zCm: number } {
  const range = (lo: number, hi: number, half: number, v: number) => (lo + half > hi - half ? (lo + hi) / 2 : Math.min(hi - half, Math.max(lo + half, v)));
  return {
    xCm: range(a.minX * 100, a.maxX * 100, fp.w / 2, pos.xCm),
    zCm: range(-a.maxZ * 100, -a.minZ * 100, fp.d / 2, pos.zCm),
  };
}
