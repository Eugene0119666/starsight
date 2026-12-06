import weddingProps from "./wedding-catalogue.json";
import { defaultLines } from "./budget";
import { makeConcept, styleOf } from "./styles";
import type { Item, Placement, Space, SpaceKind, Step, StyleId, Theme, VenueType, WeddingEvent } from "./types";
import { FLOWER_GARDEN, VILLAGE_HALL, kitSpace } from "./venue-kit";

/**
 * Demo data and the shape upgrade for data already saved in a browser.
 * Pure functions (no window), so they can be tested.
 */

export const DB_VERSION = 7;

export interface DB {
  version: number;
  events: WeddingEvent[];
  items: Item[];
}

export const T0 = Date.UTC(2026, 11, 5, 3, 0, 0);
const MIN = 60e3;
const HOUR = 3600e3;

export const newId = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 8)}`;

const ROOM: Record<VenueType, Omit<Space, "kind">> = {
  Ballroom: { widthCm: 2400, depthCm: 3600, heightCm: 700 },
  Dewan: { widthCm: 1800, depthCm: 2400, heightCm: 600 },
  Garden: { widthCm: 1500, depthCm: 2000, heightCm: 400 },
  Beach: { widthCm: 1200, depthCm: 1600, heightCm: 400 },
};

/** Starting sizes when the planner picks a kind of space. Always editable. */
export function defaultSpace(kind: SpaceKind, venue: VenueType): Space {
  if (kind === "stage") return { kind, widthCm: 300, depthCm: 250, heightCm: 300 };
  if (kind === "table") return { kind, widthCm: 180, depthCm: 180, heightCm: 60 };
  return { kind, ...ROOM[venue] };
}

export function defaultThemes(style: StyleId): Theme[] {
  const s = styleOf(style);
  return [{ name: s.label, palette: [...s.palette] }];
}

function item(over: Partial<Item> & Pick<Item, "id" | "name" | "vendor" | "category" | "widthCm" | "depthCm" | "heightCm" | "priceSen">): Item {
  return { priceUnit: "rent", colours: [], photo: null, modelUrl: null, status: "approved", note: "", createdAt: T0 - 26 * HOUR, reviewedAt: T0 - 25 * HOUR, ...over };
}

/** The pelamin's Hi3D model (docs/hi3d-proof/pelamin-set). Sizes match the model's proportions; they are still made up. */
const PELAMIN_V3 = { widthCm: 360, depthCm: 260, heightCm: 270, colours: ["#efe9de", "#5c6b3f", "#c47e5f"], modelUrl: "/models/pelamin-set.glb" };
/** What the pelamin looked like before it had a model (v2), so an unchanged saved copy can be upgraded. */
const PELAMIN_V2 = { widthCm: 360, depthCm: 150, heightCm: 260, colours: ["#1f4d3a", "#d9b26a"] };

/** Individual props with editable, estimated rental prices. The three assembled "Template ·" sets were taken out (Eugene, 6 Dec). */
function weddingCatalogue(): Item[] {
  const models = [
    { slug: "hi3d-bubble-balloon", name: "Bubble Balloon", category: "Decor", widthCm: 62, depthCm: 62, heightCm: 100, priceSen: 12000 },
    { slug: "hi3d-floral-light", name: "White Floral Light", category: "Lighting", widthCm: 66, depthCm: 100, heightCm: 50, priceSen: 15000 },
    ...weddingProps,
  ];
  return models.map(({ slug, ...entry }) => item({
    ...entry, id: `it-${slug}`, modelUrl: `/models/${slug}.glb`, vendor: "StarSight catalogue",
  }));
}

/** Starter catalogue. Sizes in cm, prices in sen. */
/** Seed items taken out of the catalogue. Accounts made before keep them stored, but they are hidden unless an event uses them. */
export const RETIRED_ITEM_IDS = new Set(["it-wedding-template-welcome", "it-wedding-template-garden", "it-wedding-template-cake"]);

/** Hide retired seed items that no event places. */
export function withoutRetired(db: DB): DB {
  const placed = new Set(db.events.flatMap((e) => e.placements.map((p) => p.itemId)));
  return { ...db, items: db.items.filter((i) => !RETIRED_ITEM_IDS.has(i.id) || placed.has(i.id)) };
}

export function seedItems(): Item[] {
  return [
    item({ id: "it-arch", name: "Floral arch", vendor: "Melati Florist", category: "Arch", widthCm: 240, depthCm: 60, heightCm: 240, priceSen: 35000, colours: ["#f3ead7", "#d9b26a"] }),
    item({ id: "it-backdrop", name: "Rattan backdrop panel", vendor: "Melati Florist", category: "Backdrop", widthCm: 320, depthCm: 30, heightCm: 250, priceSen: 45000, colours: ["#c8a67a"] }),
    item({ id: "it-lantern", name: "Paper lantern", vendor: "Seri Ayu Events", category: "Lighting", widthCm: 30, depthCm: 30, heightCm: 45, priceSen: 1500, colours: ["#f6e7c8", "#c94f3d"] }),
    item({
      id: "it-pelamin",
      name: "Pelamin set, two seats",
      vendor: "Seri Ayu Events",
      category: "Pelamin",
      ...PELAMIN_V3,
      priceSen: 280000,
    }),
    item({ id: "it-stand", name: "Flower stand", vendor: "Melati Florist", category: "Florals", widthCm: 45, depthCm: 45, heightCm: 120, priceSen: 8000, colours: ["#f3ead7"] }),
    item({
      id: "it-easel",
      name: "Welcome sign easel",
      vendor: "Seri Ayu Events",
      category: "Signage",
      widthCm: 60,
      depthCm: 45,
      heightCm: 170,
      priceSen: 6000,
      status: "review",
      reviewedAt: null,
      createdAt: T0 - 2 * HOUR,
    }),
    ...weddingCatalogue(),
  ];
}

const place = (itemId: string, xCm: number, zCm: number, qty = 1, id = `pl-${itemId}-${xCm}-${zCm}`): Placement => ({ id, itemId, qty, xCm, zCm, rotationDeg: 0, tint: null });

const PELAMIN_PLACEMENT = "pl-it-pelamin-0-1100";

export function baseEvent(over: Partial<WeddingEvent> & { id: string; style: StyleId }): WeddingEvent {
  const s = styleOf(over.style);
  const venueType = over.venueType ?? "Ballroom";
  return {
    couple: "",
    date: "",
    venueType,
    venueName: "",
    guests: 200,
    budget: null,
    palette: [...s.palette],
    notes: "",
    referenceImage: null,
    step: 1,
    concept: null,
    layout: { tableShape: "round", focal: s.focal, aisle: true, florals: "light", lighting: "warm", ...s.layout },
    shots: [],
    lines: [],
    space: defaultSpace("room", venueType),
    placements: [],
    deliverySen: 0,
    themes: defaultThemes(over.style),
    share: { slug: "", published: false, showBudget: false, publishedAt: null },
    feedback: [],
    createdAt: T0,
    updatedAt: T0,
    ...over,
  };
}

/** The event set in the hall that is built from one photo, element by element (lib/venue-kit). */
export const HALL_EVENT_ID = "nurul-hakim";

export function hallEvent(): WeddingEvent {
  const e = baseEvent({
    id: HALL_EVENT_ID,
    style: "malay",
    couple: "Nurul & Hakim",
    date: "2027-02-06",
    venueType: "Dewan",
    venueName: "Community hall (built from one photo)",
    guests: 120,
    budget: 18000,
    notes: "Small majlis in a community hall. The hall in 3D is drawn in code around the measured floor, with crops of the photo on the stage end and windows.",
    step: 3,
    space: kitSpace(VILLAGE_HALL),
    placements: [place("it-pelamin", 0, 680), place("it-stand", -260, 640), place("it-stand", 260, 640), place("it-lantern", 0, 200, 12)],
    deliverySen: 12000,
    createdAt: T0 - 30 * MIN,
    updatedAt: T0 - 20 * MIN,
  });
  e.concept = makeConcept(e);
  return e;
}

export const GARDEN_EVENT_ID = "hana-irfan";

export function gardenEvent(): WeddingEvent {
  const e = baseEvent({
    id: GARDEN_EVENT_ID,
    style: "garden",
    couple: "Hana & Irfan",
    date: "2027-04-10",
    venueType: "Garden",
    venueName: "Flower garden lawn (built from one photo)",
    guests: 150,
    budget: 30000,
    notes: "Afternoon ceremony on the lawn. The garden in 3D is drawn in code around the measured area; the dashed line on the grass is that area.",
    step: 3,
    space: kitSpace(FLOWER_GARDEN),
    placements: [place("it-arch", 0, 250), place("it-stand", -200, 250), place("it-stand", 200, 250), place("it-lantern", 0, -100, 10)],
    deliverySen: 8000,
    createdAt: T0 - 25 * MIN,
    updatedAt: T0 - 15 * MIN,
  });
  e.concept = makeConcept(e);
  return e;
}

export function seedDB(): DB {
  const aisyah = baseEvent({
    id: "aisyah-daniel",
    style: "malay",
    couple: "Aisyah & Daniel",
    date: "2027-03-20",
    venueType: "Dewan",
    venueName: "Dewan Seri Cempaka, Shah Alam",
    guests: 400,
    budget: 45000,
    notes: "Bride wants emerald and gold, family prefers a classic pelamin.",
    step: 5,
    space: { kind: "room", widthCm: 1800, depthCm: 2400, heightCm: 600 },
    placements: [place("it-pelamin", 0, 1060, 1, PELAMIN_PLACEMENT), place("it-stand", -240, 1100), place("it-stand", 240, 1100), place("it-lantern", 0, 600, 20)],
    deliverySen: 15000,
    themes: [
      { name: "Emerald & gold", palette: [...styleOf("malay").palette] },
      { name: "Ivory & sage", palette: ["#5f7161", "#f4efe6", "#c9b79c", "#8a6f4e"] },
    ],
    share: { slug: "aisyah-daniel", published: true, showBudget: true, publishedAt: T0 - 4 * HOUR + 18 * MIN },
    createdAt: T0 - 5 * HOUR,
    updatedAt: T0 - HOUR,
  });
  aisyah.concept = makeConcept(aisyah);
  aisyah.lines = defaultLines(aisyah)
    // the pelamin is now a vendor item with a real price, so drop its estimate line
    .filter((l) => l.item !== "Pelamin set-up")
    .map((l, i) =>
      i === 0 ? { ...l, vendor: "Dewan Seri Cempaka", unitCost: 2800, status: "Confirmed" as const } : i === 1 ? { ...l, vendor: "Katering Mak Long", unitCost: 48, status: "Quoted" as const } : l,
    );

  // The doc's worked example: a 3.0 m stage wall, an arch 2.4 m wide, 10 lanterns, RM80 delivery = RM580.
  const priya = baseEvent({
    id: "priya-arjun",
    style: "garden",
    couple: "Priya & Arjun",
    date: "2027-01-16",
    venueType: "Garden",
    venueName: "Glasshouse garden, Seputeh",
    guests: 150,
    budget: 35000,
    step: 4,
    space: { kind: "stage", widthCm: 300, depthCm: 250, heightCm: 300 },
    placements: [place("it-arch", 0, 60), place("it-lantern", 0, -80, 10)],
    deliverySen: 8000,
    createdAt: T0 - 3 * HOUR,
    updatedAt: T0 - 2 * HOUR,
  });
  priya.concept = makeConcept(priya);

  const mei = baseEvent({
    id: "meiling-jason",
    style: "chinese",
    couple: "Mei Ling & Jason",
    date: "2027-05-08",
    venueType: "Ballroom",
    guests: 300,
    budget: 80000,
    step: 1,
    createdAt: T0 - 9000e3,
    updatedAt: T0 - 9000e3,
  });

  return { version: DB_VERSION, events: [aisyah, priya, mei, hallEvent(), gardenEvent()], items: seedItems() };
}

const STEP_FROM_V1: Record<number, Step> = { 1: 1, 2: 2, 3: 4, 4: 5 };

/** Bring saved data up to the current shape. v1 (no version) had four steps and no items, space or placements. */
export function normalizeDB(raw: unknown): DB {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as { events?: unknown }).events)) return seedDB();
  const r = raw as { version?: number; events: Partial<WeddingEvent>[]; items?: Item[] };
  const v1 = !r.version || r.version < 2;
  const events = r.events
    .filter((e): e is Partial<WeddingEvent> & { id: string } => !!e && typeof e.id === "string")
    .map((e) => {
      const style = (e.style ?? "malay") as StyleId;
      const b = baseEvent({ id: e.id, style, venueType: e.venueType ?? "Ballroom" });
      const step = v1 ? (STEP_FROM_V1[e.step ?? 1] ?? 1) : ((e.step ?? 1) as Step);
      return {
        ...b,
        ...e,
        style,
        step,
        space: e.space ?? b.space,
        placements: Array.isArray(e.placements) ? e.placements : [],
        deliverySen: typeof e.deliverySen === "number" ? e.deliverySen : 0,
        themes: Array.isArray(e.themes) && e.themes.length ? e.themes : b.themes,
        share: { ...b.share, ...(e.share ?? {}), publishedAt: e.share?.publishedAt ?? null },
        feedback: Array.isArray(e.feedback) ? e.feedback : [],
        lines: Array.isArray(e.lines) ? e.lines : [],
        shots: Array.isArray(e.shots) ? e.shots : [],
      } as WeddingEvent;
    });
  const saved = Array.isArray(r.items) && r.items.length ? r.items : null;
  if (!saved) return { version: DB_VERSION, events, items: seedItems() };
  const from = r.version ?? 1;
  let db: DB = { version: DB_VERSION, events, items: saved };
  if (from < 3) db = upgradeToV3(db);
  if (from < 4) db = upgradeToV4(db);
  if (from < 5) db = upgradeToV5(db);
  if (from < 7) {
    const catalogue = weddingCatalogue();
    const defaults = new Map(catalogue.map((item) => [item.id, item]));
    const ids = new Set(db.items.map((item) => item.id));
    const savedItems = db.items.map((item) => {
      const priced = defaults.get(item.id);
      return priced && item.modelUrl === priced.modelUrl && item.priceSen === 0 ? { ...item, priceSen: priced.priceSen } : item;
    });
    db = { ...db, items: [...savedItems, ...catalogue.filter((item) => !ids.has(item.id))] };
  }
  return withoutRetired(db);
}

/** v4 adds the event set in the photo-built hall, once. A planner who deletes it later does not get it back. */
export const upgradeToV4 = (db: DB): DB => addDemoEvent(db, hallEvent());

/** v5 adds the event set in the photo-built flower garden, once, in the same way. */
export const upgradeToV5 = (db: DB): DB => addDemoEvent(db, gardenEvent());

/** Add a demo event unless it is there already, placing only the items the vendors still have approved. */
function addDemoEvent(db: DB, demo: WeddingEvent): DB {
  if (db.events.some((e) => e.id === demo.id)) return db;
  const placeable = new Set(db.items.filter((i) => i.modelUrl || i.status === "approved").map((i) => i.id));
  return { ...db, events: [...db.events, { ...demo, placements: demo.placements.filter((p) => placeable.has(p.itemId)) }] };
}

const sameColours = (a: string[], b: string[]) => a.length === b.length && a.every((c, i) => c.toLowerCase() === b[i].toLowerCase());

/**
 * v3 gives the seed pelamin its Hi3D model. A saved pelamin gets the model only if it has none, and its new
 * size and colours only if nobody changed them. The seeded Aisyah placement moves 40 cm forward so the
 * deeper pelamin still fits, unless the planner already moved it.
 */
export function upgradeToV3(db: DB): DB {
  const items = db.items.map((it) => {
    if (it.id !== "it-pelamin" || it.modelUrl) return it;
    const unchanged = it.widthCm === PELAMIN_V2.widthCm && it.depthCm === PELAMIN_V2.depthCm && it.heightCm === PELAMIN_V2.heightCm && sameColours(it.colours, PELAMIN_V2.colours);
    return unchanged ? { ...it, ...PELAMIN_V3 } : { ...it, modelUrl: PELAMIN_V3.modelUrl };
  });
  const resized = items.find((i) => i.id === "it-pelamin")?.depthCm === PELAMIN_V3.depthCm;
  const events = db.events.map((e) =>
    resized && e.placements.some((p) => p.id === PELAMIN_PLACEMENT && p.zCm === 1100)
      ? { ...e, placements: e.placements.map((p) => (p.id === PELAMIN_PLACEMENT && p.zCm === 1100 ? { ...p, zCm: 1060 } : p)) }
      : e,
  );
  return { version: DB_VERSION, events, items };
}
