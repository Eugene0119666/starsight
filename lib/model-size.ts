import type { Item } from "./types";

/**
 * Size test for a Hi3D model. Hi3D returns a model in its own units (usually a unit box), so the
 * viewer scales it by the vendor's measured height and keeps its proportions. Width and depth then
 * come from the model, and we compare them with the typed sizes. The fit check never uses these:
 * code decides fit from the typed sizes, the model only shows the shape.
 */

/** Team threshold: width and depth within 10% of the measured size. */
export const MODEL_TOLERANCE = 0.1;

/** Model bounding box in its own units: x = width, y = height, z = depth (glTF: +Y up, front faces +Z). */
export interface ModelBox {
  x: number;
  y: number;
  z: number;
}

export interface ModelSize {
  /** Uniform scale from model units to metres. */
  scale: number;
  wCm: number;
  dCm: number;
  hCm: number;
  /** Signed difference from the typed size, as a fraction (0.05 = model is 5% wider). */
  widthOff: number;
  depthOff: number;
  withinTolerance: boolean;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function modelSize(box: ModelBox, item: Pick<Item, "widthCm" | "depthCm" | "heightCm">): ModelSize | null {
  if (!(box.x > 0 && box.y > 0 && box.z > 0) || !(item.heightCm > 0)) return null;
  const scale = item.heightCm / 100 / box.y;
  const wCm = round1(box.x * scale * 100);
  const dCm = round1(box.z * scale * 100);
  const widthOff = item.widthCm > 0 ? (wCm - item.widthCm) / item.widthCm : 0;
  const depthOff = item.depthCm > 0 ? (dCm - item.depthCm) / item.depthCm : 0;
  return {
    scale,
    wCm,
    dCm,
    hCm: item.heightCm,
    widthOff,
    depthOff,
    withinTolerance: Math.abs(widthOff) <= MODEL_TOLERANCE + 1e-9 && Math.abs(depthOff) <= MODEL_TOLERANCE + 1e-9,
  };
}

export function pct(off: number): string {
  const p = Math.round(off * 100);
  return p === 0 ? "±0%" : `${p > 0 ? "+" : "−"}${Math.abs(p)}%`;
}

/** One line for the vendor check, e.g. "Scaled to 270 cm high, the model is 362 × 259 cm (width ±0%, depth ±0%). Within 10%." */
export function modelSizeLabel(m: ModelSize): string {
  const verdict = m.withinTolerance ? `Within ${MODEL_TOLERANCE * 100}%` : `More than ${MODEL_TOLERANCE * 100}% off`;
  return `Scaled to ${m.hCm} cm high, the model is ${Math.round(m.wCm)} × ${Math.round(m.dCm)} cm (width ${pct(m.widthOff)}, depth ${pct(m.depthOff)}). ${verdict}.`;
}
