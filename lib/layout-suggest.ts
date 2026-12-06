import { z } from "zod";
import { checkFit } from "./fit";
import { depth, freeSpot, type Shape } from "./overlap";

/**
 * Suggest layouts (Layout step): the AI picks props from the planner's own catalogue and places them on the area;
 * code then checks every piece (it exists, is a ticked type, fits the area, overlaps nothing, stays in budget) before
 * the planner sees a card. The AI chooses what and roughly where; code owns sizes, fit and money.
 *
 * Coordinates are the placement's: xCm across (left negative), zCm towards the back wall (front negative), in cm.
 */

export interface CatalogueEntry {
  id: string;
  name: string;
  category: string;
  widthCm: number;
  depthCm: number;
  heightCm: number;
  priceSen: number;
  colours: string[];
}

export interface Blocked {
  name: string;
  kind: "rect" | "circle";
  xCm: number;
  zCm: number;
  /** Width and depth; for a circle both are the diameter. */
  w: number;
  d: number;
}

export interface SuggestRequest {
  brief: { couple: string; eventType?: string; style: string; want?: string; palette: string[]; guests: number; budgetSen: number | null; types: string[]; note: string };
  area: { key: string; label: string; xFrom: number; xTo: number; zFront: number; zBack: number; heightCm: number };
  blocked: Blocked[];
  catalogue: CatalogueEntry[];
}

export interface SuggestedItem {
  itemId: string;
  qty: number;
  xCm: number;
  zCm: number;
  rotationDeg: 0 | 90 | 180 | 270;
  tint: string | null;
  reason: string;
}

export interface LayoutOption {
  title: string;
  idea: string;
  items: SuggestedItem[];
  totalSen: number;
  /** What code changed or dropped, in plain words. */
  notes: string[];
}

export const SUGGEST_LIMITS = { catalogue: 80, blocked: 160, maxChars: 60_000 };

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const num = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);

/** Reads and bounds the browser's request; never trusts sizes or prices it cannot check. */
export function readSuggestRequest(raw: unknown): { ok: true; req: SuggestRequest } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Send the brief, the area and the catalogue." };
  const r = raw as Record<string, unknown>;
  const b = (r.brief ?? {}) as Record<string, unknown>;
  const a = (r.area ?? {}) as Record<string, unknown>;
  const area = {
    key: str(a.key, 20) || "floor",
    label: str(a.label, 40) || "Floor",
    xFrom: num(a.xFrom, -20000, 20000),
    xTo: num(a.xTo, -20000, 20000),
    zFront: num(a.zFront, -20000, 20000),
    zBack: num(a.zBack, -20000, 20000),
    heightCm: num(a.heightCm, 100, 5000) ?? 300,
  };
  if (area.xFrom === null || area.xTo === null || area.zFront === null || area.zBack === null || area.xTo - area.xFrom < 100 || area.zBack - area.zFront < 100) {
    return { ok: false, error: "The area is missing or smaller than 1 m." };
  }
  const catalogue: CatalogueEntry[] = (Array.isArray(r.catalogue) ? r.catalogue : []).slice(0, SUGGEST_LIMITS.catalogue).flatMap((x) => {
    const c = (x ?? {}) as Record<string, unknown>;
    const id = str(c.id, 80);
    const w = num(c.widthCm, 1, 5000), d = num(c.depthCm, 1, 5000), h = num(c.heightCm, 1, 5000);
    if (!id || w === null || d === null || h === null) return [];
    return [{ id, name: str(c.name, 80) || id, category: str(c.category, 40) || "Decor", widthCm: w, depthCm: d, heightCm: h, priceSen: Math.round(num(c.priceSen, 0, 1e9) ?? 0), colours: (Array.isArray(c.colours) ? c.colours : []).slice(0, 4).map((v) => str(v, 9)).filter(Boolean) }];
  });
  if (!catalogue.length) return { ok: false, error: "The catalogue has no approved items to choose from." };
  const blocked: Blocked[] = (Array.isArray(r.blocked) ? r.blocked : []).slice(0, SUGGEST_LIMITS.blocked).flatMap((x) => {
    const o = (x ?? {}) as Record<string, unknown>;
    const xCm = num(o.xCm, -20000, 20000), zCm = num(o.zCm, -20000, 20000), w = num(o.w, 1, 10000), d = num(o.d, 1, 10000);
    if (xCm === null || zCm === null || w === null || d === null) return [];
    return [{ name: str(o.name, 60) || "item", kind: o.kind === "circle" ? "circle" : "rect", xCm, zCm, w, d }];
  });
  const budget = num(b.budgetSen, 0, 1e10);
  return {
    ok: true,
    req: {
      brief: {
        couple: str(b.couple, 80),
        eventType: str(b.eventType, 40),
        style: str(b.style, 40),
        want: str(b.want, 500),
        palette: (Array.isArray(b.palette) ? b.palette : []).slice(0, 4).map((v) => str(v, 9)).filter(Boolean),
        guests: Math.round(num(b.guests, 0, 5000) ?? 0),
        budgetSen: budget === null ? null : Math.round(budget),
        types: (Array.isArray(b.types) ? b.types : []).slice(0, 12).map((v) => str(v, 40)).filter(Boolean),
        note: str(b.note, 300),
      },
      area: area as SuggestRequest["area"],
      blocked,
      catalogue,
    },
  };
}

export const LayoutOptionsSchema = z.object({
  options: z.array(z.object({
    title: z.string().describe('Two or three words naming the look, e.g. "Classic emerald"'),
    idea: z.string().describe("One sentence on the idea, for the planner to read to the customer"),
    items: z.array(z.object({
      itemId: z.string().describe("The id of a catalogue item, exactly as given"),
      qty: z.number().describe("How many at this spot, 1 to 20 (e.g. 10 lanterns hung over one area)"),
      xCm: z.number().describe("Centre across the area in cm (left negative)"),
      zCm: z.number().describe("Centre in cm towards the back wall (front negative)"),
      rotationDeg: z.number().describe("0, 90, 180 or 270"),
      tint: z.string().nullable().describe("#RRGGBB from the palette to recolour the item, or null to keep its colours"),
      reason: z.string().describe("Why this item here, under 15 words"),
    })).describe("3 to 10 placements"),
  })).describe("Exactly 3 different options"),
});
export type LayoutOptionsAnswer = z.infer<typeof LayoutOptionsSchema>;

export const SUGGEST_SYSTEM = `You are an experienced Malaysian event decorator (weddings, engagements, birthdays, corporate launches) helping an event planner dress a venue.
You get the customer's brief, one area of the venue in centimetres, what already stands there (table sets, the aisle, decor) and the planner's catalogue.
Answer exactly 3 clearly different options. Each option places 3 to 10 catalogue items.

Rules:
- Use only catalogue ids, exactly as given. Never invent an item.
- Choose items that suit the event type (a wedding, engagement, birthday, corporate launch…), the style and what the customer wants.
- When the brief lists prop types, use only items of those categories.
- Keep every item inside the area, clear of everything listed as already standing there, with about 60 cm to walk around it.
- Put the focal piece (pelamin, arch or backdrop) at the back, facing the guests; frame entrances and the aisle; spread florals and lighting so the room feels balanced.
- Rotation 0 faces the guests (the front). Turn side pieces 90 or 270 only when that reads better.
- Stay within the decor budget when one is given (price × qty per item, prices in sen; RM 1 = 100 sen).
- Tint only with palette colours, and only items that come in plain colours.
- Keep reasons short and concrete.`;

/** The user message: the brief, the area, what stands there and the catalogue, as compact JSON. */
export function suggestUserText(req: SuggestRequest, previousTitles: string[] = []): string {
  return JSON.stringify({
    brief: (({ couple, ...rest }) => ({ customer: couple, ...rest }))(req.brief),
    area: req.area,
    alreadyStanding: req.blocked.map((b) => ({ name: b.name, shape: b.kind, xCm: Math.round(b.xCm), zCm: Math.round(b.zCm), widthCm: Math.round(b.w), depthCm: Math.round(b.d) })),
    catalogue: req.catalogue.map((c) => ({ id: c.id, name: c.name, category: c.category, widthCm: c.widthCm, depthCm: c.depthCm, heightCm: c.heightCm, priceSen: c.priceSen, colours: c.colours })),
    ...(previousTitles.length ? { avoidTheseOptionsAlreadyShown: previousTitles } : {}),
  });
}

const ROT = [0, 90, 180, 270] as const;
const snapRot = (deg: number): SuggestedItem["rotationDeg"] => ROT[((Math.round(deg / 90) % 4) + 4) % 4];
const HEX = /^#[0-9a-f]{6}$/i;
const rm = (sen: number) => `RM ${(sen / 100).toLocaleString("en-MY", { maximumFractionDigits: 0 })}`;

/**
 * Code's check of the AI's options: unknown or wrong-type items are dropped, sizes come from the catalogue, every item
 * is kept inside the area and nudged off anything it would stand in (dropped when there is no room), and items are
 * dropped from the end until the option is within the budget.
 */
export function checkOptions(answer: LayoutOptionsAnswer, req: SuggestRequest): LayoutOption[] {
  const byId = new Map(req.catalogue.map((c) => [c.id, c]));
  const types = new Set(req.brief.types.map((t) => t.toLowerCase()));
  const { area } = req;
  const space = { kind: "room" as const, widthCm: area.xTo - area.xFrom, depthCm: area.zBack - area.zFront, heightCm: area.heightCm };
  const cx = (area.xFrom + area.xTo) / 2, cz = (area.zFront + area.zBack) / 2;
  const fixed: Shape[] = req.blocked.map((b, i) => ({ id: `blocked-${i}`, area: "a", x: b.xCm, z: b.zCm, kind: b.kind, w: b.w, d: b.d }));

  return answer.options.slice(0, 3).map((o, oi) => {
    const notes: string[] = [];
    const placed: Shape[] = [];
    const items: SuggestedItem[] = [];
    for (const [k, s] of o.items.slice(0, 12).entries()) {
      const c = byId.get(s.itemId);
      if (!c) { notes.push("Dropped an item that is not in the catalogue."); continue; }
      if (types.size && !types.has(c.category.toLowerCase())) { notes.push(`Dropped ${c.name}: not one of the ticked types.`); continue; }
      const rotationDeg = snapRot(s.rotationDeg);
      const turned = rotationDeg === 90 || rotationDeg === 270;
      const w = turned ? c.depthCm : c.widthCm, d = turned ? c.widthCm : c.depthCm;
      const fit = checkFit(c, space, { xCm: 0, zCm: 0, rotationDeg });
      if (!fit.fits) { notes.push(`Dropped ${c.name}: ${fit.problem === "too-tall" ? "taller than the room" : "larger than the area"}.`); continue; }
      const clamp = (x: number, z: number) => ({
        xCm: Math.round(Math.min(area.xTo - w / 2, Math.max(area.xFrom + w / 2, x))),
        zCm: Math.round(Math.min(area.zBack - d / 2, Math.max(area.zFront + d / 2, z))),
      });
      const start = clamp(Number.isFinite(s.xCm) ? s.xCm : cx, Number.isFinite(s.zCm) ? s.zCm : cz);
      const shape: Shape = { id: `o${oi}-${k}`, area: "a", x: start.xCm, z: start.zCm, kind: "rect", w, d };
      const others = [...fixed, ...placed];
      let pos = start;
      if (others.some((x) => depth(shape, x) > 1)) {
        const spot = freeSpot(shape, others, clamp, 10, 800);
        if (!spot) { notes.push(`Dropped ${c.name}: no free spot left.`); continue; }
        pos = spot;
        notes.push(`Moved ${c.name} ${Math.round(Math.hypot(spot.xCm - start.xCm, spot.zCm - start.zCm))} cm to keep it clear.`);
      }
      placed.push({ ...shape, x: pos.xCm, z: pos.zCm });
      items.push({ itemId: c.id, qty: Math.max(1, Math.min(20, Math.round(s.qty) || 1)), xCm: pos.xCm, zCm: pos.zCm, rotationDeg, tint: s.tint && HEX.test(s.tint) ? s.tint.toLowerCase() : null, reason: s.reason.slice(0, 120) });
    }
    const cost = (list: SuggestedItem[]) => list.reduce((t, it) => t + (byId.get(it.itemId)?.priceSen ?? 0) * it.qty, 0);
    if (req.brief.budgetSen !== null) {
      while (items.length && cost(items) > req.brief.budgetSen) {
        const gone = items.pop()!;
        notes.push(`Dropped ${byId.get(gone.itemId)?.name ?? "an item"} to stay within ${rm(req.brief.budgetSen)}.`);
      }
    }
    return { title: o.title.slice(0, 40) || `Option ${oi + 1}`, idea: o.idea.slice(0, 200), items, totalSen: cost(items), notes: [...new Set(notes)] };
  });
}
