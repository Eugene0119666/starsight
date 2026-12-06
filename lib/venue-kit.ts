import type { Space } from "./types";

/**
 * Venues drawn from one photo, instead of one fused scan.
 *
 * One photo of a hall, given to Hi3D whole, came back as a single mesh with no scale and a bumpy floor, so nothing
 * could be measured against it. Here a venue is drawn in code at the measured size, and the photo only supplies the
 * look: a hall is split into its pieces (stage end, windows, roof trusses), and a garden into lawn, flower beds,
 * shrubs and trees. Nothing stands on the measured area, so the fit check still uses the typed sizes.
 *
 * Pure functions (no three.js), so the layouts can be tested. Coordinates are in cm like a placement: x to the
 * right, z towards the back, y up.
 */

export type KitId = "village-hall" | "flower-garden";
export type KitElementId = "stage-end" | "window" | "truss";

export interface KitElement {
  id: KitElementId;
  name: string;
  /** Hi3D model under public/venues, or null. Wins over the photo and the shapes when set. */
  modelUrl: string | null;
  /** Front-on crop of the venue photo, laid on the element's shape as a texture, or null for plain shapes. */
  photoUrl: string | null;
}

interface KitBase {
  id: KitId;
  name: string;
  /** Starting sizes in cm. Always editable. */
  space: { widthCm: number; depthCm: number; heightCm: number };
  /** How the starting sizes were found, shown to the planner. */
  sizeNote: string;
  /** One or two sentences on how the venue is drawn, shown to the planner. */
  about: string;
}

/**
 * Which of the hall's pieces are drawn, and the colours the pieces do not take from `colours`. The village hall has
 * every piece; a hall that Claude vision reads from a photo (lib/vision-pieces) turns on only what the photo shows.
 */
export interface HallPieces {
  /** Badminton court lines on the floor. */
  courtLines: boolean;
  /** A stage set into the end wall with a timber frame and curtains. Without it the end wall is plain. */
  stage: boolean;
  /** A door with exit signs either side of the stage. */
  stageDoors: boolean;
  /** Speakers high on the end wall. */
  speakers: boolean;
  /** Which long walls have windows, one per bay. */
  windows: "left" | "right" | "both" | "none";
  /** Strip lights on the roof slopes. */
  stripLights: boolean;
  /** A bar of lamps hung in front of the stage. */
  stageLights: boolean;
  noticeBoard: boolean;
  /** A doorway in the right wall. */
  sideDoor: boolean;
  /** A heater on the left wall. */
  heater: boolean;
  /** Stage curtain colour. */
  curtain: string;
  /** Window curtain colour (patterned). */
  windowCurtain: string;
  /** Timber panelling in the end gable, above the walls. */
  gable: string;
  /** Pitched roof with trusses (missing = pitched), a flat ceiling, or a coffered ceiling (a grid of deep beams). */
  ceiling?: "pitched" | "flat" | "coffered";
  /** Floor finish: timber boards (missing = boards), patterned carpet or tiles. */
  floorFinish?: "boards" | "carpet" | "tiles";
  /** Second colour of a patterned carpet, or the tile joints. */
  floorAccent?: string;
  /** Chandeliers hanging from the ceiling, 0 to 12. */
  chandeliers?: number;
}

export const HALL_PIECES: HallPieces = {
  courtLines: true,
  stage: true,
  stageDoors: true,
  speakers: true,
  windows: "left",
  stripLights: true,
  stageLights: true,
  noticeBoard: true,
  sideDoor: true,
  heater: true,
  curtain: "#6e1016",
  windowCurtain: "#6a4523",
  gable: "#b9773a",
};

/** Which parts of the garden are drawn. The flower beds round the lawn are always there. */
export interface GardenPieces {
  /** The stone path out towards the front. */
  path: boolean;
  shrubs: boolean;
  trees: boolean;
}

export const GARDEN_PIECES: GardenPieces = { path: true, shrubs: true, trees: true };

export interface HallKit extends KitBase {
  type: "hall";
  /** Missing = every piece, as in the village hall (HALL_PIECES). */
  pieces?: HallPieces;
  elements: Record<KitElementId, KitElement>;
  /** Roof rise from the top of the walls to the ridge, as a share of the room's width. */
  roofRise: number;
  /** Target length of one bay (truss to truss), cm. */
  bayCm: number;
  window: { widthCm: number; heightCm: number; sillCm: number };
  colours: { floor: string; line: string; wall: string; dado: string; skirting: string; timber: string; roof: string };
}

export interface GardenKit extends KitBase {
  type: "garden";
  /** Missing = path, shrubs and trees (GARDEN_PIECES). */
  pieces?: GardenPieces;
  /** Depth of the flower bed around the lawn, cm. */
  bedCm: number;
  /** Where the stone path leaves the lawn, degrees around the oval: 0 = right, −90 = front (towards the guests). */
  pathDeg: number;
  flowers: string[];
  colours: { lawn: string; lawnStripe: string; ground: string; stone: string; leaf: string[]; maple: string; trunk: string; skyTop: string; skyHorizon: string };
}

export type VenueKit = HallKit | GardenKit;

/** Badminton court, BWF Laws of Badminton: 13.40 m × 6.10 m outside the lines, lines 40 mm wide. */
export const COURT = { lengthCm: 1340, widthCm: 610, lineCm: 4, singlesInsetCm: 46, shortServiceCm: 198, longServiceInsetCm: 76 };

export const VILLAGE_HALL: HallKit = {
  type: "hall",
  id: "village-hall",
  name: "Village hall",
  space: { widthCm: 850, depthCm: 1650, heightCm: 320 },
  sizeNote:
    "Sizes are estimated from the badminton court painted on the floor in the photo (13.4 × 6.1 m), and height is the clear height under the roof beams. Measure the hall before you rely on them.",
  about:
    "Rebuilt in 3D code from one photo, piece by piece, at the sizes above: the floor with the court lines at their real size, the walls, roof and trusses, a stage set back into the end wall with folded velvet curtains, doors, exit signs and speakers, and sash windows set into the wall with their curtains.",
  elements: {
    "stage-end": { id: "stage-end", name: "Stage end wall", modelUrl: null, photoUrl: null },
    window: { id: "window", name: "Window with curtains", modelUrl: null, photoUrl: null },
    truss: { id: "truss", name: "Roof truss", modelUrl: null, photoUrl: null },
  },
  roofRise: 0.35,
  bayCm: 330,
  window: { widthCm: 115, heightCm: 180, sillCm: 90 },
  // taken from the photo (warm tungsten light), toned down a little
  colours: { floor: "#d9a24e", line: "#f7f4ea", wall: "#efd48a", dado: "#e8c46c", skirting: "#f6efdd", timber: "#7a3c12", roof: "#7c3a14" },
};

export const FLOWER_GARDEN: GardenKit = {
  type: "garden",
  id: "flower-garden",
  name: "Flower garden",
  space: { widthCm: 1200, depthCm: 800, heightCm: 500 },
  sizeNote: "The lawn's starting size is a guess from the photo. Height is the open-air limit you set, for example under a marquee. Measure the lawn before you rely on it.",
  about:
    "Drawn in code from one photo: an oval lawn around the measured area, with flower beds, shrubs, trees and a stone path. The dashed line on the grass is the measured area.",
  bedCm: 170,
  pathDeg: -48,
  flowers: ["#f2547a", "#ff7a3d", "#e0338f", "#ffc93c", "#8f5bd6", "#ff9fb8", "#e8452f", "#5a7fe0", "#fff3f0"],
  colours: {
    lawn: "#5f9e3a",
    lawnStripe: "#6aab43",
    ground: "#4f7a2e",
    stone: "#9aa0a3",
    leaf: ["#2f6b2a", "#3d7d33", "#4f8c3a", "#2a5a2e"],
    maple: "#7a2a2a",
    trunk: "#5b4030",
    skyTop: "#3f7fd1",
    skyHorizon: "#cfe3f5",
  },
};

export const KITS: Record<KitId, VenueKit> = { "village-hall": VILLAGE_HALL, "flower-garden": FLOWER_GARDEN };

/**
 * The kit a space uses, or null. Only rooms have one, and a venue model (lib/venue-model) takes its place. A venue
 * that Claude vision read from a photo (space.pieces) wins over the built-in looks.
 */
export function kitOf(space: Pick<Space, "kind" | "kit" | "venueModel" | "pieces">): VenueKit | null {
  if (space.kind !== "room" || space.venueModel) return null;
  if (space.pieces) return piecesKit(space.pieces);
  return space.kit ? (KITS[space.kit] ?? null) : null;
}

export const hallPieces = (kit: HallKit): HallPieces => kit.pieces ?? HALL_PIECES;
export const gardenPieces = (kit: GardenKit): GardenPieces => kit.pieces ?? GARDEN_PIECES;

/* ───────── a venue read from a photo ───────── */

/**
 * A venue Claude vision read from a photo (lib/vision-pieces): which kit it uses, and the settings the kit's code
 * draws it with. Stored on the space, so it reaches the client page too; piecesKit checks every value again when it
 * is drawn, since a stored copy can be anything.
 */
/** Something the venue read saw standing in the photos (décor and furniture), placed later from the catalogue. */
export interface SeenObject {
  kind: SeenKind;
  /** What it is, in a few words, e.g. "Champagne tower". */
  name: string;
  count: number;
  where: SeenWhere;
}
export const SEEN_KINDS = ["round-tables", "long-tables", "arch", "backdrop", "floral-stand", "cake", "welcome-sign", "aisle-light", "candelabra", "balloons", "lounge-seating", "other"] as const;
export type SeenKind = (typeof SEEN_KINDS)[number];
export const SEEN_WHERE = ["back", "aisle", "left", "right", "front", "centre"] as const;
export type SeenWhere = (typeof SEEN_WHERE)[number];

export interface VenuePieces {
  kind: "hall" | "garden";
  /** Short name of the venue, e.g. "Community hall". */
  name: string;
  /** How Claude estimated the sizes, shown to the planner. */
  sizeNote: string;
  widthCm: number;
  depthCm: number;
  heightCm: number;
  hall: {
    roofRise: number;
    bayCm: number;
    window: { widthCm: number; heightCm: number; sillCm: number };
    pieces: HallPieces;
    colours: HallKit["colours"];
  } | null;
  garden: {
    bedCm: number;
    pathDeg: number;
    flowers: string[];
    pieces: GardenPieces;
    colours: GardenKit["colours"];
  } | null;
  /** Décor and furniture seen in the photos (missing on older reads). */
  objects?: SeenObject[];
}

/** Limits on a venue read from a photo. Sizes are in cm, roofRise a share of the width. */
export const PIECES_LIMITS = {
  widthCm: [300, 6000],
  depthCm: [300, 6000],
  heightCm: [220, 2000],
  roofRise: [0.05, 0.7],
  bayCm: [200, 800],
  windowWidthCm: [50, 300],
  windowHeightCm: [60, 320],
  sillCm: [0, 200],
  bedCm: [60, 400],
  flowers: 9,
  name: 60,
  sizeNote: 300,
} as const;

const HEX_COLOUR = /^#[0-9a-fA-F]{6}$/;
const num = (v: unknown, [lo, hi]: readonly [number, number], dflt: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt);
const hex = (v: unknown, dflt: string) => (typeof v === "string" && HEX_COLOUR.test(v) ? v : dflt);
const bool = (v: unknown, dflt: boolean) => (typeof v === "boolean" ? v : dflt);
const text = (v: unknown, max: number, dflt: string) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : dflt);
const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
function colours<T extends Record<string, string | string[]>>(v: unknown, dflt: T): T {
  const o = obj(v);
  const out = { ...dflt } as Record<string, string | string[]>;
  for (const [k, d] of Object.entries(dflt)) {
    if (Array.isArray(d)) {
      const list = Array.isArray(o[k]) ? (o[k] as unknown[]).filter((c): c is string => typeof c === "string" && HEX_COLOUR.test(c)).slice(0, 6) : [];
      out[k] = list.length ? list : d;
    } else out[k] = hex(o[k], d);
  }
  return out as T;
}

/**
 * Clean a venue read from a photo: every number clamped to PIECES_LIMITS, every colour #RRGGBB (else the built-in
 * kit's), every switch a boolean. Returns null for something that is not a hall or a garden.
 */
export function cleanPieces(raw: unknown): VenuePieces | null {
  const r = obj(raw);
  const kind = r.kind === "hall" || r.kind === "garden" ? r.kind : null;
  if (!kind) return null;
  const L = PIECES_LIMITS;
  const base = kind === "hall" ? VILLAGE_HALL : FLOWER_GARDEN;
  const out: VenuePieces = {
    kind,
    name: text(r.name, L.name, kind === "hall" ? "Hall" : "Garden"),
    sizeNote: text(r.sizeNote, L.sizeNote, "Sizes are an AI estimate from the photo. Measure the venue before you rely on them."),
    widthCm: Math.round(num(r.widthCm, L.widthCm, base.space.widthCm)),
    depthCm: Math.round(num(r.depthCm, L.depthCm, base.space.depthCm)),
    heightCm: Math.round(num(r.heightCm, L.heightCm, base.space.heightCm)),
    hall: null,
    garden: null,
    objects: (Array.isArray(r.objects) ? r.objects : []).slice(0, 20).flatMap((x): SeenObject[] => {
      const o = obj(x);
      const k = SEEN_KINDS.find((v) => v === o.kind);
      if (!k) return [];
      return [{ kind: k, name: text(o.name, 40, k.replace("-", " ")), count: Math.round(num(o.count, [1, 60], 1)), where: SEEN_WHERE.find((v) => v === o.where) ?? "centre" }];
    }),
  };
  if (kind === "hall") {
    const h = obj(r.hall);
    const w = obj(h.window);
    const p = obj(h.pieces);
    const d = HALL_PIECES;
    out.hall = {
      roofRise: Math.round(num(h.roofRise, L.roofRise, VILLAGE_HALL.roofRise) * 100) / 100,
      bayCm: Math.round(num(h.bayCm, L.bayCm, VILLAGE_HALL.bayCm)),
      window: {
        widthCm: Math.round(num(w.widthCm, L.windowWidthCm, VILLAGE_HALL.window.widthCm)),
        heightCm: Math.round(num(w.heightCm, L.windowHeightCm, VILLAGE_HALL.window.heightCm)),
        sillCm: Math.round(num(w.sillCm, L.sillCm, VILLAGE_HALL.window.sillCm)),
      },
      pieces: {
        courtLines: bool(p.courtLines, false),
        stage: bool(p.stage, false),
        stageDoors: bool(p.stageDoors, false),
        speakers: bool(p.speakers, false),
        windows: p.windows === "left" || p.windows === "right" || p.windows === "both" || p.windows === "none" ? p.windows : "none",
        stripLights: bool(p.stripLights, false),
        stageLights: bool(p.stageLights, false),
        noticeBoard: bool(p.noticeBoard, false),
        sideDoor: bool(p.sideDoor, false),
        heater: bool(p.heater, false),
        curtain: hex(p.curtain, d.curtain),
        windowCurtain: hex(p.windowCurtain, d.windowCurtain),
        gable: hex(p.gable, d.gable),
        ceiling: p.ceiling === "flat" || p.ceiling === "coffered" ? p.ceiling : "pitched",
        floorFinish: p.floorFinish === "carpet" || p.floorFinish === "tiles" ? p.floorFinish : "boards",
        floorAccent: hex(p.floorAccent, "#2f3a6b"),
        chandeliers: Math.round(num(p.chandeliers, [0, 12], 0)),
      },
      colours: colours(h.colours, VILLAGE_HALL.colours),
    };
  } else {
    const g = obj(r.garden);
    const p = obj(g.pieces);
    const flowers = Array.isArray(g.flowers) ? g.flowers.filter((c): c is string => typeof c === "string" && HEX_COLOUR.test(c)).slice(0, L.flowers) : [];
    out.garden = {
      bedCm: Math.round(num(g.bedCm, L.bedCm, FLOWER_GARDEN.bedCm)),
      pathDeg: Math.round(num(g.pathDeg, [-180, 180], FLOWER_GARDEN.pathDeg)),
      flowers: flowers.length ? flowers : FLOWER_GARDEN.flowers,
      pieces: { path: bool(p.path, false), shrubs: bool(p.shrubs, false), trees: bool(p.trees, false) },
      colours: colours(g.colours, FLOWER_GARDEN.colours),
    };
  }
  return out;
}

const piecesCache = new WeakMap<object, VenueKit | null>();

/** The kit for a venue read from a photo, built from the village hall or flower garden with Claude's settings. */
export function piecesKit(raw: VenuePieces): VenueKit | null {
  if (!raw || typeof raw !== "object") return null;
  if (piecesCache.has(raw)) return piecesCache.get(raw)!;
  const p = cleanPieces(raw);
  let kit: VenueKit | null = null;
  const about = "Drawn from the pieces StarSight AI saw in your photo, at the sizes above.";
  if (p?.hall) {
    kit = {
      ...VILLAGE_HALL,
      name: p.name,
      space: { widthCm: p.widthCm, depthCm: p.depthCm, heightCm: p.heightCm },
      sizeNote: p.sizeNote,
      about,
      roofRise: p.hall.roofRise,
      bayCm: p.hall.bayCm,
      window: p.hall.window,
      pieces: p.hall.pieces,
      colours: p.hall.colours,
    };
  } else if (p?.garden) {
    kit = {
      ...FLOWER_GARDEN,
      name: p.name,
      space: { widthCm: p.widthCm, depthCm: p.depthCm, heightCm: p.heightCm },
      sizeNote: p.sizeNote,
      about,
      bedCm: p.garden.bedCm,
      pathDeg: p.garden.pathDeg,
      flowers: p.garden.flowers,
      pieces: p.garden.pieces,
      colours: p.garden.colours,
    };
  }
  piecesCache.set(raw, kit);
  return kit;
}

/** The space for a venue read from a photo: its sizes, and the pieces in place of a built-in look or a model. */
export function piecesSpace(p: VenuePieces): Space {
  return { kind: "room", widthCm: p.widthCm, depthCm: p.depthCm, heightCm: p.heightCm, kit: null, venueModel: null, pieces: p };
}

export function kitSpace(kit: VenueKit): Space {
  return { kind: "room", ...kit.space, kit: kit.id };
}

/* ───────── hall ───────── */

/** Roof rise in cm for a room of this width. */
/** A flat or coffered ceiling has no rise (and no trusses). */
export const roofRiseCm = (kit: HallKit, space: Pick<Space, "widthCm">) =>
  kit.pieces?.ceiling === "flat" || kit.pieces?.ceiling === "coffered" ? 0 : Math.round(space.widthCm * kit.roofRise);

/** Number of bays along the room: one truss between each pair. */
export const bayCount = (kit: HallKit, space: Pick<Space, "depthCm">) => Math.max(1, Math.round(space.depthCm / kit.bayCm));

/** How the model is sized: "stretch" fills the box (walls and trusses must meet the room), "height" keeps its proportions. */
export type KitFit = "stretch" | "height";

/** One element placed in the room. Position is the centre of its base in cm: x to the right, z towards the back, y up from the floor. */
export interface KitPart {
  key: string;
  element: KitElementId;
  xCm: number;
  yCm: number;
  zCm: number;
  /** Degrees clockwise seen from above, like a placement. 0 faces the guests. */
  rotationDeg: number;
  widthCm: number;
  heightCm: number;
  fit: KitFit;
  /** Which face of the model sits on (xCm, zCm): its back (on a wall), its front (flush with the room's edge) or its centre. */
  anchor: "back" | "front" | "centre";
}

/**
 * Where every element goes for a room of this size. Nothing stands on the floor: the stage end starts at the back
 * edge and goes backwards, windows sit on the left wall, trusses start at the top of the walls. So the whole floor
 * stays free for the vendors' items.
 */
export function kitParts(kit: HallKit, space: Pick<Space, "widthCm" | "depthCm" | "heightCm">): KitPart[] {
  const W = space.widthCm;
  const D = space.depthCm;
  const H = space.heightCm;
  const rise = roofRiseCm(kit, space);
  const bays = bayCount(kit, space);
  const bay = D / bays;
  const parts: KitPart[] = [{ key: "stage-end", element: "stage-end", xCm: 0, yCm: 0, zCm: D / 2, rotationDeg: 0, widthCm: W, heightCm: H + rise, fit: "stretch", anchor: "front" }];
  for (let i = 1; i < (rise > 0 ? bays : 0); i++) {
    parts.push({ key: `truss-${i}`, element: "truss", xCm: 0, yCm: H, zCm: round(-D / 2 + i * bay), rotationDeg: 0, widthCm: W, heightCm: rise, fit: "stretch", anchor: "centre" });
  }
  const win = kit.window;
  const sides = hallPieces(kit).windows;
  if (sides !== "none" && H >= win.sillCm + win.heightCm + 10 && bay >= win.widthCm + 40) {
    for (const s of sides === "both" ? [-1, 1] : sides === "left" ? [-1] : [1]) {
      for (let i = 0; i < bays; i++) {
        // on the wall, facing into the room
        const key = s < 0 ? `window-${i}` : `window-right-${i}`;
        parts.push({ key, element: "window", xCm: (s * W) / 2, yCm: win.sillCm, zCm: round(-D / 2 + (i + 0.5) * bay), rotationDeg: s < 0 ? 270 : 90, widthCm: win.widthCm, heightCm: win.heightCm, fit: "height", anchor: "back" });
      }
    }
  }
  return parts;
}

/** A painted line on the floor: centre and size in cm (x across the room, z along it). */
export interface FloorLine {
  xCm: number;
  zCm: number;
  wCm: number;
  dCm: number;
}

/**
 * The badminton court's lines at their real size, centred in the room. They give the eye a true ruler: the court
 * is 13.40 × 6.10 m whatever the camera does. Returns nothing when the room is too small to hold a court.
 */
export function courtLines(space: Pick<Space, "widthCm" | "depthCm">): FloorLine[] {
  const c = COURT;
  if (space.widthCm < c.widthCm + 60 || space.depthCm < c.lengthCm + 60) return [];
  const t = c.lineCm;
  const hw = c.widthCm / 2 - t / 2; // centre of a side line
  const hl = c.lengthCm / 2 - t / 2; // centre of a back line
  const along = (xCm: number, zCm = 0, dCm = c.lengthCm): FloorLine => ({ xCm, zCm, wCm: t, dCm });
  const across = (zCm: number): FloorLine => ({ xCm: 0, zCm, wCm: c.widthCm, dCm: t });
  const lines: FloorLine[] = [along(-hw), along(hw), along(-hw + c.singlesInsetCm), along(hw - c.singlesInsetCm), across(-hl), across(hl)];
  for (const s of [-1, 1]) {
    lines.push(across(s * c.shortServiceCm), across(s * (hl - c.longServiceInsetCm)));
    // centre line: from the short service line to the back line
    const from = c.shortServiceCm;
    const to = c.lengthCm / 2;
    lines.push(along(0, (s * (from + to)) / 2, to - from));
  }
  return lines;
}

/* ───────── garden ───────── */

/** The oval lawn: an ellipse with the measured area's proportions, just big enough to hold the whole measured area. */
export function lawnOval(space: Pick<Space, "widthCm" | "depthCm">): { rxCm: number; rzCm: number } {
  const k = Math.SQRT2 * 1.04;
  return { rxCm: round((space.widthCm / 2) * k), rzCm: round((space.depthCm / 2) * k) };
}

/** How far outside the lawn's edge a point is, in cm along the ray from the centre (negative = on the lawn). */
export function outsideLawn(oval: { rxCm: number; rzCm: number }, xCm: number, zCm: number): number {
  const r = Math.hypot(xCm, zCm);
  if (r === 0) return -Math.min(oval.rxCm, oval.rzCm);
  const e = 1 / Math.sqrt((xCm / r / oval.rxCm) ** 2 + (zCm / r / oval.rzCm) ** 2); // edge distance along this ray
  return r - e;
}

export type PlantKind = "flower" | "shrub" | "tree";

/** A plant in the garden: base centre in cm, width (diameter) and height in cm, and its colour. */
export interface Plant {
  kind: PlantKind;
  xCm: number;
  zCm: number;
  wCm: number;
  hCm: number;
  colour: string;
}

/** A flat paving stone: centre, size and turn. */
export interface Stone {
  xCm: number;
  zCm: number;
  wCm: number;
  dCm: number;
  rotationDeg: number;
}

export interface GardenLayout {
  oval: { rxCm: number; rzCm: number };
  plants: Plant[];
  stones: Stone[];
}

/**
 * The garden around a measured lawn. Flowers fill a bed all the way round the lawn. Shrubs and trees stand only
 * behind and beside it, so the front stays open the way the photo looks across the lawn. A stone path leaves the
 * lawn at pathDeg and runs out towards the front. The same space always gives the same garden.
 */
export function gardenLayout(kit: GardenKit, space: Pick<Space, "widthCm" | "depthCm">): GardenLayout {
  const oval = lawnOval(space);
  const rnd = seeded(`${kit.id}|${space.widthCm}|${space.depthCm}`);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length) % xs.length];
  const bed = kit.bedCm;

  // the path: from the lawn's edge, out and slightly round towards the front
  const stones: Stone[] = [];
  const a0 = (kit.pathDeg * Math.PI) / 180;
  const edge = (a: number) => ({ x: oval.rxCm * Math.cos(a), z: oval.rzCm * Math.sin(a) });
  const start = edge(a0);
  const out = { x: Math.cos(a0) * 0.7, z: Math.sin(a0) - 0.4 };
  const n = Math.hypot(out.x, out.z);
  const dir = { x: out.x / n, z: out.z / n };
  const pathLen = gardenPieces(kit).path ? bed + 420 : 0;
  for (let d = 30; d < pathLen; d += 62 + rnd() * 10) {
    const side = (rnd() - 0.5) * 22;
    stones.push({
      xCm: round(start.x + dir.x * d - dir.z * side),
      zCm: round(start.z + dir.z * d + dir.x * side),
      wCm: round(52 + rnd() * 22),
      dCm: round(40 + rnd() * 16),
      rotationDeg: round((rnd() - 0.5) * 30),
    });
  }
  const nearPath = (x: number, z: number, clear: number) => stones.some((s) => Math.hypot(s.xCm - x, s.zCm - z) < clear);

  const plants: Plant[] = [];
  const perimeter = Math.PI * (3 * (oval.rxCm + oval.rzCm) - Math.sqrt((3 * oval.rxCm + oval.rzCm) * (oval.rxCm + 3 * oval.rzCm)));
  // a point beyond the lawn's edge at angle a, d cm out along the outward normal
  const beyond = (a: number, d: number) => {
    const p = edge(a);
    const nx = Math.cos(a) / oval.rxCm;
    const nz = Math.sin(a) / oval.rzCm;
    const nn = Math.hypot(nx, nz);
    return { x: p.x + (nx / nn) * d, z: p.z + (nz / nn) * d };
  };
  // only behind and beside the lawn: the camera looks across the front, as in the photo
  const tallAllowed = (a: number) => Math.sin(a) > -0.25;

  // flowers: rows of clumps all the way round, low at the lawn's edge and taller towards the back of the bed
  const step = 34;
  const count = Math.round(perimeter / step);
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < count; i++) {
      const a = ((i + rnd() * 0.8 + row * 0.33) / count) * Math.PI * 2;
      const d = 18 + row * (bed / 3.2) + rnd() * 20;
      const p = beyond(a, d);
      if (nearPath(p.x, p.z, 60)) continue;
      const w = 34 + rnd() * 30 + row * 8;
      plants.push({ kind: "flower", xCm: round(p.x), zCm: round(p.z), wCm: round(w), hCm: round(w * (0.55 + rnd() * 0.25) + row * 10), colour: pick(kit.flowers) });
    }
  }
  // shrubs at the back of the bed: green, and some in flower like the azaleas in the photo
  const shrubs = gardenPieces(kit).shrubs ? Math.round(perimeter / 120) : 0;
  for (let i = 0; i < shrubs; i++) {
    const a = ((i + rnd() * 0.6) / shrubs) * Math.PI * 2;
    if (!tallAllowed(a)) continue;
    const p = beyond(a, bed + 30 + rnd() * 60);
    if (nearPath(p.x, p.z, 110)) continue;
    const w = 110 + rnd() * 110;
    const flowering = rnd() < 0.35;
    plants.push({ kind: "shrub", xCm: round(p.x), zCm: round(p.z), wCm: round(w), hCm: round(w * (0.75 + rnd() * 0.5)), colour: flowering ? pick(kit.flowers.slice(0, 3)) : pick(kit.colours.leaf) });
  }
  // trees further out
  const trees = gardenPieces(kit).trees ? Math.max(4, Math.round(perimeter / 420)) : 0;
  for (let i = 0; i < trees; i++) {
    const a = ((i + 0.2 + rnd() * 0.6) / trees) * Math.PI * 2;
    if (!tallAllowed(a)) continue;
    const p = beyond(a, bed + 260 + rnd() * 260);
    if (nearPath(p.x, p.z, 200)) continue;
    const h = 520 + rnd() * 380;
    plants.push({ kind: "tree", xCm: round(p.x), zCm: round(p.z), wCm: round(h * (0.55 + rnd() * 0.2)), hCm: round(h), colour: rnd() < 0.2 ? kit.colours.maple : pick(kit.colours.leaf) });
  }
  return { oval, plants, stones };
}

/* ───────── helpers ───────── */

const round = (n: number) => Math.round(n * 10) / 10;

/** Small fixed-seed generator (mulberry32 over a string hash), so a garden never changes between visits. */
function seeded(key: string): () => number {
  let h = 1779033703 ^ key.length;
  for (let i = 0; i < key.length; i++) {
    h = Math.imul(h ^ key.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
