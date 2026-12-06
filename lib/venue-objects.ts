import { freeSpot, depth, type Shape } from "./overlap";
import type { SeenObject } from "./venue-kit";
import type { Item, Layout, Placement, Space } from "./types";

/**
 * The décor a venue read saw in the photos, turned into real catalogue items on the floor, so the planner can move them
 * and they count in the quote. Code places them (the read only says what, how many and where); anything the catalogue
 * has no match for is drawn as a plain stand-in item at a rough size (when a resolver is given), so the room still
 * looks like the photos; the planner can make the real model from photos later. Table sets come from the guest count as always:
 * the read only sets their shape and the aisle.
 */

export const PHOTO_PREFIX = "pl-photo-";

export interface ObjectsResult {
  placements: Placement[];
  layout: Partial<Pick<Layout, "tableShape" | "aisle">>;
  /** Plain lines for the planner: what was added. */
  added: string[];
  /** Things seen that the catalogue has no match for and that were not drawn. */
  missing: string[];
  /** Things seen that the catalogue has no match for, drawn as stand-in items. */
  drawn: string[];
  /** Tables seen in the photos, for a note beside the guest count. */
  tablesSeen: number;
}

/** Which catalogue item stands in for a kind of object: by category, then by words in the name. */
const MATCH: Record<Exclude<SeenObject["kind"], "round-tables" | "long-tables" | "other">, { categories: string[]; words: RegExp | null }> = {
  arch: { categories: ["arch"], words: /arch/i },
  backdrop: { categories: ["backdrop"], words: /backdrop|drape|panel/i },
  "floral-stand": { categories: ["florals"], words: /floral|flower/i },
  cake: { categories: [], words: /cake/i },
  "welcome-sign": { categories: ["signage"], words: /welcome|sign|easel/i },
  "aisle-light": { categories: ["lighting"], words: /aisle|floor light|crystal/i },
  candelabra: { categories: [], words: /candelabra|candle/i },
  balloons: { categories: [], words: /balloon/i },
  "lounge-seating": { categories: [], words: /rattan|sofa|lounge|tea table/i },
};

/** Words of four letters or more, singular, for comparing what was seen with catalogue names. */
const wordsOf = (s: string) => new Set(s.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 4).map((w) => w.replace(/s$/, "")));

export function matchItem(kind: SeenObject["kind"], catalogue: Item[], seenName = ""): Item | null {
  if (kind === "round-tables" || kind === "long-tables" || kind === "other") return null;
  const m = MATCH[kind];
  const usable = catalogue.filter((i) => i.status === "approved" && i.category !== "Template" && !i.category.endsWith("table set"));
  const inCategory = (i: Item) => m.categories.includes(i.category.toLowerCase());
  const named = (i: Item) => (m.words ? m.words.test(i.name) : false);
  const candidates = [usable.filter((i) => inCategory(i) && named(i)), usable.filter(inCategory), usable.filter(named)].find((c) => c.length) ?? [];
  // among the candidates, the one whose name shares most words with what was seen ("floral arch" over a balloon arch)
  const seen = wordsOf(seenName);
  const score = (i: Item) => [...wordsOf(i.name)].filter((w) => seen.has(w)).length;
  return candidates.reduce<Item | null>((best, i) => (!best || score(i) > score(best) ? i : best), null);
}

/** Where object k of n goes for a "where", before the overlap check moves it clear. Room centred on 0, back at +depth/2. */
function spot(where: SeenObject["where"], k: number, n: number, it: Item, space: Space): { xCm: number; zCm: number; rotationDeg: 0 | 90 | 180 | 270 } {
  const W = space.widthCm, D = space.depthCm;
  const spread = (span: number) => (n === 1 ? 0 : -span / 2 + (k * span) / (n - 1));
  switch (where) {
    case "back":
      return { xCm: Math.round(spread(Math.min(W * 0.6, n * (it.widthCm + 60)))), zCm: Math.round(D / 2 - it.depthCm / 2 - 40), rotationDeg: 0 };
    case "front":
      return { xCm: Math.round(spread(Math.min(W * 0.6, n * (it.widthCm + 60)))), zCm: Math.round(-D / 2 + it.depthCm / 2 + 60), rotationDeg: 0 };
    case "left":
    case "right": {
      const side = where === "left" ? -1 : 1;
      return { xCm: Math.round(side * (W / 2 - it.depthCm / 2 - 30)), zCm: Math.round(spread(D * 0.7)), rotationDeg: side < 0 ? 90 : 270 };
    }
    case "aisle": {
      // pairs either side of the central aisle, from the front towards the back
      const pairs = Math.ceil(n / 2);
      const row = Math.floor(k / 2);
      const side = k % 2 ? 1 : -1;
      const z = pairs === 1 ? 0 : -D * 0.35 + (row * D * 0.7) / (pairs - 1);
      return { xCm: Math.round(side * (60 + it.widthCm / 2 + 15)), zCm: Math.round(z), rotationDeg: 0 };
    }
    default:
      return { xCm: Math.round(spread(W * 0.5)), zCm: Math.round(spread(D * 0.4)), rotationDeg: 0 };
  }
}

/** Note on a stand-in item drawn from the venue photos; also how such items are found again on the next read. */
export const DRAWN_NOTE = "Drawn from the venue photos: a stand-in shape at a rough size. Make it from photos and add the vendor's price.";

/** Rough real sizes (cm) for things a venue read names that catalogues often lack; round ones are drawn as cylinders. */
const ROUGH: { words: RegExp; w: number; d: number; h: number; round?: boolean }[] = [
  { words: /champagne|tower/i, w: 90, d: 90, h: 160, round: true },
  { words: /podium|lectern|rostrum/i, w: 60, d: 50, h: 120 },
  { words: /pillar|column|pedestal|plinth/i, w: 50, d: 50, h: 200, round: true },
  { words: /vase|urn|lantern|candle/i, w: 40, d: 40, h: 80, round: true },
  { words: /screen|projector|led wall|tv/i, w: 300, d: 30, h: 220 },
  { words: /dance floor/i, w: 500, d: 500, h: 3 },
  { words: /photo ?booth|booth/i, w: 250, d: 250, h: 230 },
  { words: /bar|counter|buffet/i, w: 300, d: 80, h: 110 },
  { words: /piano/i, w: 150, d: 150, h: 100 },
  { words: /table/i, w: 180, d: 75, h: 76 },
  { words: /swing|gazebo|pergola|canopy/i, w: 300, d: 300, h: 260 },
  { words: /plant|tree|topiary|shrub/i, w: 60, d: 60, h: 150, round: true },
];

/** A stand-in catalogue item for something the venue read saw that the catalogue lacks, sized roughly by its name. */
export function drawnItemFields(name: string): Omit<Item, "id" | "createdAt" | "reviewedAt" | "status"> {
  const r = ROUGH.find((x) => x.words.test(name)) ?? { w: 80, d: 80, h: 120, round: false };
  const clean = name.trim().replace(/\s+/g, " ").slice(0, 60) || "Décor from photos";
  return {
    name: clean.charAt(0).toUpperCase() + clean.slice(1), vendor: "", category: r.round ? "Table decor" : "Other",
    widthCm: r.w, depthCm: r.d, heightCm: r.h, priceSen: 0, priceUnit: "rent", colours: ["#d8d2c4"],
    photo: null, modelUrl: null, note: DRAWN_NOTE,
  };
}

/** Turns what the read saw into placements (at most 8 of one kind), a layout hint and the lists for the planner. */
export function objectsToPlacements(
  seen: SeenObject[], catalogue: Item[], space: Space,
  /** Gives the stand-in item for something the catalogue lacks (finding the one drawn last time, or making one). */
  draw?: (name: string) => Item,
): ObjectsResult {
  const placements: Placement[] = [];
  const added: string[] = [];
  const missing: string[] = [];
  const drawn: string[] = [];
  const layout: ObjectsResult["layout"] = {};
  let tablesSeen = 0;
  const shapes: Shape[] = [];
  const clampFor = (w: number, d: number) => (x: number, z: number) => ({
    xCm: Math.round(Math.min(space.widthCm / 2 - w / 2, Math.max(-space.widthCm / 2 + w / 2, x))),
    zCm: Math.round(Math.min(space.depthCm / 2 - d / 2, Math.max(-space.depthCm / 2 + d / 2, z))),
  });
  for (const o of seen) {
    if (o.kind === "round-tables" || o.kind === "long-tables") {
      layout.tableShape = o.kind === "long-tables" ? "long" : "round";
      tablesSeen += o.count;
      continue;
    }
    if (o.where === "aisle") layout.aisle = true;
    const match = matchItem(o.kind, catalogue, o.name);
    const it = match ?? draw?.(o.name) ?? null;
    if (!it) {
      missing.push(o.count > 1 ? `${o.name} × ${o.count}` : o.name);
      continue;
    }
    const n = Math.min(8, o.count);
    let placed = 0;
    for (let k = 0; k < n; k++) {
      const s = spot(o.where, k, n, it, space);
      const turned = s.rotationDeg === 90 || s.rotationDeg === 270;
      const w = turned ? it.depthCm : it.widthCm, d = turned ? it.widthCm : it.depthCm;
      if (w > space.widthCm || d > space.depthCm) break;
      const clamp = clampFor(w, d);
      let pos = clamp(s.xCm, s.zCm);
      const shape: Shape = { id: `${PHOTO_PREFIX}${placements.length}`, area: "floor", x: pos.xCm, z: pos.zCm, kind: "rect", w, d };
      if (shapes.some((x) => depth(shape, x) > 1)) {
        const free = freeSpot(shape, shapes, clamp, 10, 600);
        if (!free) continue;
        pos = free;
      }
      shapes.push({ ...shape, x: pos.xCm, z: pos.zCm });
      placements.push({ id: shape.id, itemId: it.id, qty: 1, xCm: pos.xCm, zCm: pos.zCm, rotationDeg: s.rotationDeg, tint: null });
      placed++;
    }
    if (placed && match) added.push(`${it.name}${placed > 1 ? ` × ${placed}` : ""} (for “${o.name}”)`);
    else if (placed) drawn.push(`${it.name}${placed > 1 ? ` × ${placed}` : ""}`);
    else if (!match) missing.push(o.name);
  }
  return { placements, layout, added, missing, drawn, tablesSeen };
}
