import { freeSpot, depth, type Shape } from "./overlap";
import type { SeenObject } from "./venue-kit";
import type { Item, Layout, Placement, Space } from "./types";

/**
 * The décor a venue read saw in the photos, turned into real catalogue items on the floor, so the planner can move them
 * and they count in the quote. Code places them (the read only says what, how many and where); anything the catalogue
 * has no match for is listed so the planner can make it from photos. Table sets come from the guest count as always:
 * the read only sets their shape and the aisle.
 */

export const PHOTO_PREFIX = "pl-photo-";

export interface ObjectsResult {
  placements: Placement[];
  layout: Partial<Pick<Layout, "tableShape" | "aisle">>;
  /** Plain lines for the planner: what was added. */
  added: string[];
  /** Things seen that the catalogue has no match for. */
  missing: string[];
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

/** Turns what the read saw into placements (at most 8 of one kind), a layout hint and the lists for the planner. */
export function objectsToPlacements(seen: SeenObject[], catalogue: Item[], space: Space): ObjectsResult {
  const placements: Placement[] = [];
  const added: string[] = [];
  const missing: string[] = [];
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
    const it = matchItem(o.kind, catalogue, o.name);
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
    if (placed) added.push(`${it.name}${placed > 1 ? ` × ${placed}` : ""} (for “${o.name}”)`);
  }
  return { placements, layout, added, missing, tablesSeen };
}
