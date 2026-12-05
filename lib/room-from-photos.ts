import type { Vec3 } from "./venue-model";

/**
 * Photo-to-scene in code, in place of the vision model Jinyang's editor calls (scene-editor/visual_layout.py): no API,
 * no credits, the same answer every time. The room is built from the measured sizes: floor, four walls, a ceiling and
 * an optional stage across the front. For each wall photo the planner marks the wall's four corners, and the photo is
 * straightened (a perspective warp) and laid on the inside of that wall at its real size. Floor and ceiling colours
 * are taken from just below and above the marked wall.
 *
 * Parts are named as in his editor ("Front wall …", "Roof …", "Floor …", "Stage …"), so the cutaway and the layout
 * areas of lib/venue-model work on the result. This file is pure and tested; lib/room-build.ts draws and exports it.
 */

export type Wall = "front" | "rear" | "left" | "right";

/**
 * The walls in the order the planner fills them, named as seen from the entrance. The far wall is the stage end: his
 * "Front wall", at −z, the far side of the 3D view.
 */
export const WALLS: { key: Wall; label: string; hint: string }[] = [
  { key: "front", label: "Far wall", hint: "the stage end, facing you as you walk in" },
  { key: "rear", label: "Entrance wall", hint: "turn round: the wall you came in by" },
  { key: "left", label: "Left wall", hint: "on your left as you face the far wall" },
  { key: "right", label: "Right wall", hint: "on your right as you face the far wall" },
];

/** A point in a photo, 0..1 across and down. */
export type Pt = [number, number];
/** A wall's corners in its photo, standing in the room facing that wall: floor left, floor right, ceiling right, ceiling left. */
export type Quad = [Pt, Pt, Pt, Pt];
export const DEFAULT_QUAD: Quad = [
  [0.08, 0.85],
  [0.92, 0.85],
  [0.92, 0.12],
  [0.08, 0.12],
];

export interface RoomSpec {
  widthCm: number;
  lengthCm: number;
  heightCm: number;
  /** A platform against the front wall, the full width of the room; null for none. */
  stage: { depthCm: number; heightCm: number } | null;
}

export interface BoxPart {
  name: string;
  center: Vec3;
  size: Vec3;
  color: string;
}

/** A photo laid on the inside of a wall: a plane facing into the room, turned about y. */
export interface PhotoPart {
  name: string;
  wall: Wall;
  center: Vec3;
  width: number;
  height: number;
  rotY: number;
}

export interface RoomPlan {
  boxes: BoxPart[];
  photos: PhotoPart[];
}

export const ROOM_COLOURS = { floor: "#b59a74", wall: "#e9dfcd", ceiling: "#f3eee6", stage: "#7c5b3e" };
/** Wall and floor thickness in metres. The walls stand inside the measured size, so the model is exactly that size. */
const WALL = 0.1;
const FLOOR = 0.1;
/** Gap between a wall and its photo, so the two never flicker. */
const GAP = 0.004;

/** Sizes the plan accepts, in cm: the same limits as the space. */
export const STAGE_LIMITS = { depthMin: 50, heightMin: 10, heightMax: 150 };

/** The room's parts in scene metres: x to the right, y up, z towards the guests; floor top at 0, centred. */
export function roomPlan(spec: RoomSpec, colours: Partial<typeof ROOM_COLOURS> = {}): RoomPlan {
  const c = { ...ROOM_COLOURS, ...colours };
  const W = spec.widthCm / 100;
  const L = spec.lengthCm / 100;
  const H = spec.heightCm / 100;
  const boxes: BoxPart[] = [
    { name: "Floor boards", center: [0, -FLOOR / 2, 0], size: [W, FLOOR, L], color: c.floor },
    { name: "Front wall", center: [0, H / 2, -L / 2 + WALL / 2], size: [W, H, WALL], color: c.wall },
    { name: "Rear wall", center: [0, H / 2, L / 2 - WALL / 2], size: [W, H, WALL], color: c.wall },
    { name: "Left wall", center: [-W / 2 + WALL / 2, H / 2, 0], size: [WALL, H, L - 2 * WALL], color: c.wall },
    { name: "Right wall", center: [W / 2 - WALL / 2, H / 2, 0], size: [WALL, H, L - 2 * WALL], color: c.wall },
    { name: "Roof ceiling", center: [0, H + WALL / 2, 0], size: [W, WALL, L], color: c.ceiling },
  ];
  if (spec.stage) {
    const room = L - 2 * WALL;
    const d = Math.min(Math.max(spec.stage.depthCm, STAGE_LIMITS.depthMin) / 100, room * 0.6);
    const h = Math.min(Math.max(spec.stage.heightCm, STAGE_LIMITS.heightMin), STAGE_LIMITS.heightMax) / 100;
    boxes.push({ name: "Stage platform", center: [0, h / 2, -L / 2 + WALL + d / 2], size: [W - 2 * WALL, h, d], color: c.stage });
  }
  // the inside of each wall, seen from the room: the photo's left edge is on the viewer's left
  const inW = W - 2 * WALL;
  const inL = L - 2 * WALL;
  const photos: PhotoPart[] = [
    { name: "Front wall photo", wall: "front", center: [0, H / 2, -L / 2 + WALL + GAP], width: inW, height: H, rotY: 0 },
    { name: "Rear wall photo", wall: "rear", center: [0, H / 2, L / 2 - WALL - GAP], width: inW, height: H, rotY: Math.PI },
    { name: "Left wall photo", wall: "left", center: [-W / 2 + WALL + GAP, H / 2, 0], width: inL, height: H, rotY: Math.PI / 2 },
    { name: "Right wall photo", wall: "right", center: [W / 2 - WALL - GAP, H / 2, 0], width: inL, height: H, rotY: -Math.PI / 2 },
  ];
  return { boxes, photos };
}

/** Bounding box of a part, for checks and for lib/venue-model. Photos are flat, as thick as their gap. */
export function planParts(plan: RoomPlan): { name: string; min: Vec3; max: Vec3 }[] {
  const box = (name: string, c: Vec3, s: Vec3) => ({ name, min: c.map((v, k) => v - s[k] / 2) as Vec3, max: c.map((v, k) => v + s[k] / 2) as Vec3 });
  return [
    ...plan.boxes.map((b) => box(b.name, b.center, b.size)),
    ...plan.photos.map((p) => box(p.name, p.center, Math.abs(Math.sin(p.rotY)) > 0.5 ? [0.001, p.height, p.width] : [p.width, p.height, 0.001])),
  ];
}

/* ───────── straightening a wall photo ───────── */

/**
 * The perspective map from the unit square (u across, v down the wall) to the photo, through the four marked corners:
 * (0,0) ceiling left, (1,0) ceiling right, (1,1) floor right, (0,1) floor left. Solved as the standard square-to-quad
 * projective map.
 */
export function homography(q: Quad): (u: number, v: number) => Pt {
  const [bl, br, tr, tl] = q;
  const [x0, y0] = tl;
  const [x1, y1] = tr;
  const [x2, y2] = br;
  const [x3, y3] = bl;
  const sx = x0 - x1 + x2 - x3;
  const sy = y0 - y1 + y2 - y3;
  let a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number;
  if (Math.abs(sx) < 1e-12 && Math.abs(sy) < 1e-12) {
    // a parallelogram: no perspective
    a = x1 - x0;
    b = x2 - x1;
    c = x0;
    d = y1 - y0;
    e = y2 - y1;
    f = y0;
    g = 0;
    h = 0;
  } else {
    const dx1 = x1 - x2;
    const dx2 = x3 - x2;
    const dy1 = y1 - y2;
    const dy2 = y3 - y2;
    const den = dx1 * dy2 - dx2 * dy1;
    g = (sx * dy2 - dx2 * sy) / den;
    h = (dx1 * sy - sx * dy1) / den;
    a = x1 - x0 + g * x1;
    b = x3 - x0 + h * x3;
    c = x0;
    d = y1 - y0 + g * y1;
    e = y3 - y0 + h * y3;
    f = y0;
  }
  return (u, v) => {
    const w = g * u + h * v + 1;
    return [(a * u + b * v + c) / w, (d * u + e * v + f) / w];
  };
}

/** A quad is usable when its corners are in order (no crossing) and it is not tiny. */
export function quadOk(q: Quad): boolean {
  const cross = (o: Pt, p: Pt, r: Pt) => (p[0] - o[0]) * (r[1] - o[1]) - (p[1] - o[1]) * (r[0] - o[0]);
  const turns = q.map((p, i) => cross(p, q[(i + 1) % 4], q[(i + 2) % 4]));
  const area = Math.abs(q.reduce((s, p, i) => s + p[0] * q[(i + 1) % 4][1] - q[(i + 1) % 4][0] * p[1], 0)) / 2;
  return (turns.every((t) => t > 0) || turns.every((t) => t < 0)) && area > 0.02;
}

/**
 * Straighten the marked wall: for each pixel of an outW × outH picture of the wall, read the photo (RGBA, w × h) at
 * the matching point, with bilinear smoothing. Points outside the photo take `fill`.
 */
export function rectify(rgba: ArrayLike<number>, w: number, h: number, q: Quad, outW: number, outH: number, fill: [number, number, number] = [233, 223, 205]): Uint8ClampedArray<ArrayBuffer> {
  const map = homography(q);
  const out = new Uint8ClampedArray(outW * outH * 4);
  for (let j = 0; j < outH; j++)
    for (let i = 0; i < outW; i++) {
      const [px, py] = map((i + 0.5) / outW, (j + 0.5) / outH);
      const x = px * w - 0.5;
      const y = py * h - 0.5;
      const o = (j * outW + i) * 4;
      out[o + 3] = 255;
      if (x < -0.5 || y < -0.5 || x > w - 0.5 || y > h - 0.5) {
        out[o] = fill[0];
        out[o + 1] = fill[1];
        out[o + 2] = fill[2];
        continue;
      }
      const x0 = Math.max(0, Math.min(w - 1, Math.floor(x)));
      const y0 = Math.max(0, Math.min(h - 1, Math.floor(y)));
      const x1 = Math.min(w - 1, x0 + 1);
      const y1 = Math.min(h - 1, y0 + 1);
      const fx = Math.min(1, Math.max(0, x - x0));
      const fy = Math.min(1, Math.max(0, y - y0));
      for (let k = 0; k < 3; k++) {
        const top = rgba[(y0 * w + x0) * 4 + k] * (1 - fx) + rgba[(y0 * w + x1) * 4 + k] * fx;
        const bottom = rgba[(y1 * w + x0) * 4 + k] * (1 - fx) + rgba[(y1 * w + x1) * 4 + k] * fx;
        out[o + k] = top * (1 - fy) + bottom * fy;
      }
    }
  return out;
}

const hex = (rgb: number[]) => `#${rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")}`;

/** Mean colour of the photo at these points (0..1), as #rrggbb, or null when none fall inside. */
export function meanColour(rgba: ArrayLike<number>, w: number, h: number, points: Pt[]): string | null {
  const sum = [0, 0, 0];
  let n = 0;
  for (const [px, py] of points) {
    if (px < 0 || py < 0 || px > 1 || py > 1) continue;
    const i = (Math.min(h - 1, Math.floor(py * h)) * w + Math.min(w - 1, Math.floor(px * w))) * 4;
    for (let k = 0; k < 3; k++) sum[k] += rgba[i + k];
    n++;
  }
  return n ? hex(sum.map((s) => s / n)) : null;
}

/** Mean colour of the marked wall, from a 9 × 9 grid inside its corners. */
export function wallColour(rgba: ArrayLike<number>, w: number, h: number, q: Quad): string | null {
  const map = homography(q);
  const pts: Pt[] = [];
  for (let j = 0; j < 9; j++) for (let i = 0; i < 9; i++) pts.push(map((i + 0.5) / 9, (j + 0.5) / 9));
  return meanColour(rgba, w, h, pts);
}

/** Average of #rrggbb colours, or null for none. */
export function averageHex(colours: (string | null | undefined)[]): string | null {
  const rgb = colours.filter((c): c is string => !!c && /^#[0-9a-f]{6}$/i.test(c)).map((c) => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16)));
  return rgb.length ? hex([0, 1, 2].map((k) => rgb.reduce((s, v) => s + v[k], 0) / rgb.length)) : null;
}

/** #rrggbb as 0..255 numbers. */
export const rgbOf = (c: string): [number, number, number] => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16)) as [number, number, number];

/** Points halfway between the marked floor line and the bottom of the photo (floor), or the ceiling line and the top. */
export function floorAndCeilingPoints(q: Quad): { floor: Pt[]; ceiling: Pt[] } {
  const [bl, br, tr, tl] = q;
  const along = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const ts = [0.2, 0.35, 0.5, 0.65, 0.8];
  return {
    floor: ts.map((t) => along(bl, br, t)).map(([x, y]) => [x, y + (1 - y) * 0.5]),
    ceiling: ts.map((t) => along(tl, tr, t)).map(([x, y]) => [x, y * 0.5]),
  };
}

/** Size of the straightened picture for a wall of this shape, at most `max` pixels on its long side. */
export function textureSize(widthM: number, heightM: number, max = 1024): { w: number; h: number } {
  const k = max / Math.max(widthM, heightM);
  return { w: Math.max(16, Math.round(widthM * k)), h: Math.max(16, Math.round(heightM * k)) };
}
