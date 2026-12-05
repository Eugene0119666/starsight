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

export interface HallKit extends KitBase {
  type: "hall";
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

/** The kit a space uses, or null. Only rooms have one, and a venue model (lib/venue-model) takes its place. */
export function kitOf(space: Pick<Space, "kind" | "kit" | "venueModel">): VenueKit | null {
  return space.kind === "room" && space.kit && !space.venueModel ? (KITS[space.kit] ?? null) : null;
}

export function kitSpace(kit: VenueKit): Space {
  return { kind: "room", ...kit.space, kit: kit.id };
}

/* ───────── hall ───────── */

/** Roof rise in cm for a room of this width. */
export const roofRiseCm = (kit: HallKit, space: Pick<Space, "widthCm">) => Math.round(space.widthCm * kit.roofRise);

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
  for (let i = 1; i < bays; i++) {
    parts.push({ key: `truss-${i}`, element: "truss", xCm: 0, yCm: H, zCm: round(-D / 2 + i * bay), rotationDeg: 0, widthCm: W, heightCm: rise, fit: "stretch", anchor: "centre" });
  }
  const win = kit.window;
  if (H >= win.sillCm + win.heightCm + 10 && bay >= win.widthCm + 40) {
    for (let i = 0; i < bays; i++) {
      // on the left wall, facing into the room
      parts.push({ key: `window-${i}`, element: "window", xCm: -W / 2, yCm: win.sillCm, zCm: round(-D / 2 + (i + 0.5) * bay), rotationDeg: 270, widthCm: win.widthCm, heightCm: win.heightCm, fit: "height", anchor: "back" });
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
  const pathLen = bed + 420;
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
  const shrubs = Math.round(perimeter / 120);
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
  const trees = Math.max(4, Math.round(perimeter / 420));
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
