import type { Item, PriceUnit } from "./types";

/** Rules for a vendor item. Pure, so it can be tested and reused by a server route later. */

export const MODEL_RE = /^\/models\/[\w.-]+\.glb$/;
export const SIZE_MAX_CM = 2000;
export const PRICE_MAX_SEN = 100_000_00; // RM 100,000
export const MAX_COLOURS = 4;
export const CATEGORIES = ["Arch", "Backdrop", "Pelamin", "Florals", "Lighting", "Signage", "Table decor", "Furniture", "Other"];

export type ItemFields = Pick<Item, "name" | "vendor" | "category" | "widthCm" | "depthCm" | "heightCm" | "priceSen" | "priceUnit" | "colours" | "photo" | "modelUrl">;

export type ItemErrors = Partial<Record<keyof ItemFields, string>>;

const HEX = /^#[0-9a-f]{6}$/i;

export function validateItem(f: ItemFields): ItemErrors {
  const e: ItemErrors = {};
  if (!f.name.trim()) e.name = "Give the item a name.";
  else if (f.name.length > 60) e.name = "Keep the name under 60 characters.";
  if (!f.vendor.trim()) e.vendor = "Say which vendor owns it.";
  else if (f.vendor.length > 60) e.vendor = "Keep the vendor name under 60 characters.";
  for (const k of ["widthCm", "depthCm", "heightCm"] as const) {
    const v = f[k];
    if (!Number.isFinite(v) || v < 1 || v > SIZE_MAX_CM) e[k] = `Between 1 and ${SIZE_MAX_CM} cm.`;
  }
  if (!Number.isInteger(f.priceSen) || f.priceSen < 0 || f.priceSen > PRICE_MAX_SEN) e.priceSen = "Between RM 0 and RM 100,000.";
  if (f.priceUnit !== "rent" && f.priceUnit !== "sale") e.priceUnit = "Rent or sale.";
  if (f.colours.length > MAX_COLOURS || f.colours.some((c) => !HEX.test(c))) e.colours = `Up to ${MAX_COLOURS} colours.`;
  if (f.modelUrl && !MODEL_RE.test(f.modelUrl)) e.modelUrl = "Use a file in public/models, e.g. /models/arch.glb";
  return e;
}

/** Changing what a client pays for or what must fit (size, price) sends an approved item back for review. */
export function needsReReview(before: Pick<Item, "widthCm" | "depthCm" | "heightCm" | "priceSen" | "priceUnit">, after: ItemFields): boolean {
  return (
    before.widthCm !== after.widthCm ||
    before.depthCm !== after.depthCm ||
    before.heightCm !== after.heightCm ||
    before.priceSen !== after.priceSen ||
    before.priceUnit !== after.priceUnit
  );
}

export const emptyItem = (): ItemFields => ({
  name: "",
  vendor: "",
  category: "Other",
  widthCm: 0,
  depthCm: 0,
  heightCm: 0,
  priceSen: 0,
  priceUnit: "rent" satisfies PriceUnit,
  colours: [],
  photo: null,
  modelUrl: null,
});
