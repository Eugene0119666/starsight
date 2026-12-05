import type { Item, Placement, Rotation, Space } from "./types";

/**
 * Fit check in centimetres. Code decides fit from typed sizes; the 3D model only shows the shape.
 * Part B can extend this for 3D (overlaps between items, real mesh bounds).
 */

export type FitProblem = "too-wide" | "too-deep" | "too-tall" | "outside";

export interface FitResult {
  fits: boolean;
  /** The main problem, or null when the item fits. */
  problem: FitProblem | null;
  /** How many cm the item misses by for that problem (0 when it fits). */
  byCm: number;
  /** Spare width in cm when it fits (space width minus item footprint width), else 0. */
  spareCm: number;
}

type Size = Pick<Item, "widthCm" | "depthCm" | "heightCm">;
type Pos = Pick<Placement, "xCm" | "zCm" | "rotationDeg">;

/** Footprint after rotation: 90 and 270 swap width and depth. */
export function footprint(item: Size, rotationDeg: Rotation): { w: number; d: number } {
  return rotationDeg === 90 || rotationDeg === 270 ? { w: item.depthCm, d: item.widthCm } : { w: item.widthCm, d: item.depthCm };
}

const round = (n: number) => Math.round(n * 10) / 10;

export function checkFit(item: Size, space: Space, pos: Pos = { xCm: 0, zCm: 0, rotationDeg: 0 }): FitResult {
  const { w, d } = footprint(item, pos.rotationDeg);
  const h = item.heightCm;

  if (h > space.heightCm) return { fits: false, problem: "too-tall", byCm: round(h - space.heightCm), spareCm: 0 };

  if (space.kind === "table") {
    // Round table: the footprint's corners must stay inside the circle.
    const r = space.widthCm / 2;
    const halfDiag = Math.hypot(w / 2, d / 2);
    if (halfDiag > r) return { fits: false, problem: "too-wide", byCm: round(halfDiag * 2 - space.widthCm), spareCm: 0 };
    const corners = [
      [pos.xCm - w / 2, pos.zCm - d / 2],
      [pos.xCm + w / 2, pos.zCm - d / 2],
      [pos.xCm - w / 2, pos.zCm + d / 2],
      [pos.xCm + w / 2, pos.zCm + d / 2],
    ];
    const far = Math.max(...corners.map(([x, z]) => Math.hypot(x, z)));
    if (far > r) return { fits: false, problem: "outside", byCm: round(far - r), spareCm: 0 };
    return { fits: true, problem: null, byCm: 0, spareCm: round(space.widthCm - halfDiag * 2) };
  }

  if (w > space.widthCm) return { fits: false, problem: "too-wide", byCm: round(w - space.widthCm), spareCm: 0 };
  if (d > space.depthCm) return { fits: false, problem: "too-deep", byCm: round(d - space.depthCm), spareCm: 0 };

  const outX = Math.abs(pos.xCm) + w / 2 - space.widthCm / 2;
  const outZ = Math.abs(pos.zCm) + d / 2 - space.depthCm / 2;
  const out = Math.max(outX, outZ);
  if (out > 0) return { fits: false, problem: "outside", byCm: round(out), spareCm: 0 };

  return { fits: true, problem: null, byCm: 0, spareCm: round(space.widthCm - w) };
}

export function fitLabel(r: FitResult): string {
  if (r.fits) return r.spareCm > 0 ? `Fits · ${fmtCm(r.spareCm)} spare` : "Fits";
  switch (r.problem) {
    case "too-wide":
      return `Too wide by ${fmtCm(r.byCm)}`;
    case "too-deep":
      return `Too deep by ${fmtCm(r.byCm)}`;
    case "too-tall":
      return `Too tall by ${fmtCm(r.byCm)}`;
    default:
      return `${fmtCm(r.byCm)} outside the space`;
  }
}

export function fmtCm(n: number): string {
  return `${Number.isInteger(n) ? n : n.toFixed(1)} cm`;
}

/** Keep a placement inside the space where possible (used after a drag or a rotation). */
export function clampToSpace(item: Size, space: Space, pos: Pos): { xCm: number; zCm: number } {
  const { w, d } = footprint(item, pos.rotationDeg);
  if (space.kind === "table") {
    const r = Math.max(0, space.widthCm / 2 - Math.hypot(w / 2, d / 2));
    const dist = Math.hypot(pos.xCm, pos.zCm);
    if (dist <= r || dist === 0) return { xCm: pos.xCm, zCm: pos.zCm };
    return { xCm: (pos.xCm / dist) * r, zCm: (pos.zCm / dist) * r };
  }
  const maxX = Math.max(0, space.widthCm / 2 - w / 2);
  const maxZ = Math.max(0, space.depthCm / 2 - d / 2);
  return { xCm: Math.max(-maxX, Math.min(maxX, pos.xCm)), zCm: Math.max(-maxZ, Math.min(maxZ, pos.zCm)) };
}
