import type { Item, Placement } from "./types";
import { footprint } from "./fit";

/**
 * Overlap check in centimetres, on the floor plan. Code only: each placed item is a rectangle (turns are 90° steps,
 * so it stays square to the room) and a round table set is a circle. Items on different areas (floor, stage, lawn)
 * never overlap. Edges that only touch do not count.
 */

export interface Shape {
  id: string;
  /** "floor" when the placement has no area. */
  area: string;
  x: number;
  z: number;
  kind: "rect" | "circle";
  /** Rectangle width and depth after the turn; for a circle both are the diameter. */
  w: number;
  d: number;
}

export interface Overlap {
  a: string;
  b: string;
  /** How far the two shapes go into each other, in cm (rounded to 1 cm). */
  byCm: number;
}

/** Overlaps of 1 cm or less are treated as touching (drag snaps to 5 cm). */
const TOUCH_CM = 1;

export const isRoundSet = (it: Pick<Item, "category">) => it.category === "Round table set";

export function shapeOf(it: Item, p: Pick<Placement, "id" | "xCm" | "zCm" | "rotationDeg" | "area">): Shape {
  const area = p.area || "floor";
  if (isRoundSet(it)) return { id: p.id, area, x: p.xCm, z: p.zCm, kind: "circle", w: it.widthCm, d: it.widthCm };
  const { w, d } = footprint(it, p.rotationDeg);
  return { id: p.id, area, x: p.xCm, z: p.zCm, kind: "rect", w, d };
}

/**
 * How deep two shapes overlap in cm. Negative when they are apart: minus the gap between them. Shapes on different
 * areas are never close (-Infinity).
 */
export function depth(a: Shape, b: Shape): number {
  if (a.area !== b.area) return -Infinity;
  if (a.kind === "rect" && b.kind === "rect") {
    const ox = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2);
    const oz = Math.min(a.z + a.d / 2, b.z + b.d / 2) - Math.max(a.z - a.d / 2, b.z - b.d / 2);
    if (ox > 0 && oz > 0) return Math.min(ox, oz);
    if (ox <= 0 && oz <= 0) return -Math.hypot(ox, oz);
    return Math.min(ox, oz);
  }
  if (a.kind === "circle" && b.kind === "circle") return a.w / 2 + b.w / 2 - Math.hypot(a.x - b.x, a.z - b.z);
  const [c, r] = a.kind === "circle" ? [a, b] : [b, a];
  const radius = c.w / 2;
  const nx = Math.max(r.x - r.w / 2, Math.min(c.x, r.x + r.w / 2));
  const nz = Math.max(r.z - r.d / 2, Math.min(c.z, r.z + r.d / 2));
  const dist = Math.hypot(c.x - nx, c.z - nz);
  if (dist > 0) return radius - dist;
  // the circle's centre is inside the rectangle: the way out is to the nearest edge, plus the radius
  const toEdge = Math.min(c.x - (r.x - r.w / 2), r.x + r.w / 2 - c.x, c.z - (r.z - r.d / 2), r.z + r.d / 2 - c.z);
  return radius + toEdge;
}

/**
 * True when shape a stands wholly inside shape b's footprint: a flower stand on the pelamin's platform, a centrepiece
 * on a table. That is standing on it, not an overlap.
 */
export function inside(a: Shape, b: Shape): boolean {
  if (a.area !== b.area) return false;
  const corners: [number, number][] = a.kind === "rect"
    ? [[a.x - a.w / 2, a.z - a.d / 2], [a.x + a.w / 2, a.z - a.d / 2], [a.x - a.w / 2, a.z + a.d / 2], [a.x + a.w / 2, a.z + a.d / 2]]
    : [[a.x - a.w / 2, a.z], [a.x + a.w / 2, a.z], [a.x, a.z - a.w / 2], [a.x, a.z + a.w / 2]];
  return b.kind === "rect"
    ? corners.every(([x, z]) => Math.abs(x - b.x) <= b.w / 2 && Math.abs(z - b.z) <= b.d / 2)
    : corners.every(([x, z]) => Math.hypot(x - b.x, z - b.z) <= b.w / 2);
}

/** Every pair of shapes that overlap by more than touching, leaving out one standing wholly on the other. */
export function findOverlaps(shapes: Shape[]): Overlap[] {
  const out: Overlap[] = [];
  for (let i = 0; i < shapes.length; i++) {
    for (let j = i + 1; j < shapes.length; j++) {
      const a = shapes[i];
      const b = shapes[j];
      const byCm = depth(a, b);
      if (byCm > TOUCH_CM && !inside(a, b) && !inside(b, a)) out.push({ a: a.id, b: b.id, byCm: Math.round(byCm) });
    }
  }
  return out;
}

/** Placements and table sets as shapes; placements whose item is unknown are left out. */
export function shapesFor(placements: Placement[], byId: Map<string, Item>): Shape[] {
  const out: Shape[] = [];
  for (const p of placements) {
    const it = byId.get(p.itemId);
    if (it) out.push(shapeOf(it, p));
  }
  return out;
}

/** For one placement: what it overlaps most, or null. */
export function worstFor(id: string, overlaps: Overlap[]): { other: string; byCm: number } | null {
  let best: { other: string; byCm: number } | null = null;
  for (const o of overlaps) {
    if (o.a !== id && o.b !== id) continue;
    const other = o.a === id ? o.b : o.a;
    if (!best || o.byCm > best.byCm) best = { other, byCm: o.byCm };
  }
  return best;
}

/** Ids of every placement that overlaps something. */
export function overlapIds(overlaps: Overlap[]): Set<string> {
  const ids = new Set<string>();
  for (const o of overlaps) {
    ids.add(o.a);
    ids.add(o.b);
  }
  return ids;
}

/**
 * The nearest spot where a shape overlaps nothing, searched in rings of `stepCm` around where it stands now, up to
 * `maxCm` away. `clamp` keeps a candidate inside the room or area (it may move it). Null when no free spot was found.
 */
export function freeSpot(
  shape: Shape,
  others: Shape[],
  clamp: (xCm: number, zCm: number) => { xCm: number; zCm: number },
  stepCm = 10,
  maxCm = 1500,
): { xCm: number; zCm: number } | null {
  // strict: a free spot touches nothing, not even something it could stand on
  const free = (x: number, z: number) => others.every((o) => o.id === shape.id || depth({ ...shape, x, z }, o) <= TOUCH_CM);
  for (let ring = 1; ring * stepCm <= maxCm; ring++) {
    const r = ring * stepCm;
    // 8 directions at first, more as the ring grows, so the step along the ring stays near stepCm
    const n = Math.max(8, Math.round((2 * Math.PI * r) / stepCm));
    let best: { xCm: number; zCm: number; dist: number } | null = null;
    for (let k = 0; k < n; k++) {
      const t = (2 * Math.PI * k) / n;
      const c = clamp(Math.round(shape.x + r * Math.cos(t)), Math.round(shape.z + r * Math.sin(t)));
      if (!free(c.xCm, c.zCm)) continue;
      const dist = Math.hypot(c.xCm - shape.x, c.zCm - shape.z);
      if (!best || dist < best.dist) best = { ...c, dist };
    }
    if (best) return { xCm: best.xCm, zCm: best.zCm };
  }
  return null;
}
