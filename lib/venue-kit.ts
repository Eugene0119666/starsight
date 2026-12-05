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
  /** Width of the flagstone path, cm. */
  pathCm: number;
  /**
   * Where the path runs round the lawn, degrees around the oval: 0 = right, 90 = back, −90 = front (towards the
   * guests). It leads in through the front bed for the first 30 degrees, then hugs the lawn's edge.
   */
  pathFromDeg: number;
  pathToDeg: number;
  /** Bloom colours of the azaleas and bedding in each bed, as in the photo. */
  beds: Record<BedSide, string[]>;
  colours: {
    lawn: string;
    ground: string;
    soil: string;
    stone: string[];
    joint: string;
    leaf: string[];
    foliage: string[];
    spikes: string[];
    rhododendron: string[];
    hedge: string;
    maple: string;
    copper: string;
    lime: string;
    blossom: string;
    conifer: string;
    trunk: string;
    skyTop: string;
    skyHorizon: string;
  };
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
    "Rebuilt in 3D code from one photo: an oval lawn around the measured area, deep beds of azaleas, delphiniums and bedding all round it, rhododendrons and clipped hedges behind, a Japanese maple, conifers and a ring of trees, and a flagstone path along the lawn's right side. The dashed line on the grass is the measured area.",
  bedCm: 200,
  pathCm: 120,
  pathFromDeg: -100,
  pathToDeg: 38,
  // bloom colours taken from the photo, a little stronger to hold up under the scene's tone mapping
  beds: {
    front: ["#ff5a1f", "#ff2f74", "#ff4a3d", "#e01f2c", "#ff7a2a", "#ffc414", "#ff3f98", "#ff8fb6"],
    left: ["#ffc414", "#ffdd33", "#8f52e0", "#ff3f86", "#e01f2c", "#fbf3ec", "#ff9a2a"],
    back: ["#ff3f92", "#d01c78", "#e62a45", "#b046d2", "#ff79ad", "#fbf3ec", "#ff5a46", "#9a4fe0"],
    right: ["#ffc414", "#ff951a", "#8a48dc", "#d01c78", "#ff2f74", "#ffdd33", "#fbf3ec"],
  },
  colours: {
    lawn: "#3b8a18",
    ground: "#3f6a22",
    soil: "#33251a",
    stone: ["#a9adad", "#9ba2a8", "#b5b1a6", "#8e979d", "#a3a49c"],
    joint: "#55594a",
    leaf: ["#2c6a22", "#3c7d2a", "#4c8f2f", "#285a25", "#5a9a32"],
    foliage: ["#7a1d2c", "#93243a", "#a3c93c", "#c9d65a", "#5b2a4a"],
    spikes: ["#3f63e6", "#5a7cf0", "#7a52d8", "#9a6ae6", "#2f4fd0"],
    rhododendron: ["#e8338a", "#d01c78", "#f05a9a", "#c42050", "#b046d2", "#ff6a86"],
    hedge: "#2a5622",
    maple: "#82283a",
    copper: "#6a2c44",
    lime: "#86c23a",
    blossom: "#f0b4cb",
    conifer: "#21452a",
    trunk: "#5b4030",
    skyTop: "#2462cc",
    skyHorizon: "#d2e4f6",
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

/**
 * What a plant is drawn as. flower: a mound covered in blooms (azaleas, bedding). spike: upright flower spikes
 * (delphiniums, salvias). foliage: a coloured leaf mound with no blooms. shrub: a big rhododendron, in flower or
 * green. hedge: a clipped block, turned along the bed. tree, conifer, maple: the trees round the garden.
 */
export type PlantKind = "flower" | "spike" | "foliage" | "shrub" | "hedge" | "tree" | "conifer" | "maple";

/**
 * A plant in the garden: base centre in cm, width and height in cm, depth in cm (the width again for round plants;
 * a hedge block's thickness), turn in degrees (from +x towards +z), bloom colour and leaf colour. A plant whose
 * colour is its leaf colour has no blooms.
 */
export interface Plant {
  kind: PlantKind;
  xCm: number;
  zCm: number;
  wCm: number;
  dCm: number;
  hCm: number;
  rotationDeg: number;
  colour: string;
  leaf: string;
}

/** A flat paving stone: centre, length along the path, width across it, and turn (from +x towards +z). */
export interface Stone {
  xCm: number;
  zCm: number;
  wCm: number;
  dCm: number;
  rotationDeg: number;
}

type Pt = [number, number];

export interface GardenLayout {
  oval: { rxCm: number; rzCm: number };
  plants: Plant[];
  stones: Stone[];
  /** The path's two edges, lawn side first, as matching points along it. The joints between stones show this ground. */
  path: { inner: Pt[]; outer: Pt[] };
  /** The planted soil round the lawn: matching inner and outer edges, closed (the last point repeats the first). */
  bed: { inner: Pt[]; outer: Pt[] };
}

export type BedSide = "front" | "left" | "back" | "right";

/** Which bed a point round the lawn is in, by its angle (0 = right, 90 = back, −90 = front). */
export function bedSide(angleRad: number): BedSide {
  const s = Math.sin(angleRad);
  if (s < -0.55) return "front";
  if (s > 0.55) return "back";
  return Math.cos(angleRad) > 0 ? "right" : "left";
}

/** Tallest a plant may be between the guests and the lawn, so the front stays open as in the photo. */
export const FRONT_MAX_CM = 95;

/**
 * The garden around a measured lawn, laid out as in the photo. A flagstone path hugs the lawn's right side and leads
 * out through the front bed. Beds go all the way round: low bedding at the lawn's edge, then azaleas, with
 * delphinium spikes and coloured foliage among them, and big rhododendrons at the back of the bed. Clipped hedges
 * stand behind the side beds, a few feature trees behind and beside (a Japanese maple back left, conifers, a copper
 * tree, a tree in blossom), and a ring of woodland further out closes the view. Nothing tall stands in front of the
 * lawn. The same space always gives the same garden.
 */
export function gardenLayout(kit: GardenKit, space: Pick<Space, "widthCm" | "depthCm">): GardenLayout {
  const oval = lawnOval(space);
  const rnd = seeded(`${kit.id}|${space.widthCm}|${space.depthCm}`);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length) % xs.length];
  const between = (a: number, b: number) => a + rnd() * (b - a);
  const c = kit.colours;
  const rad = (d: number) => (d * Math.PI) / 180;

  const edge = (a: number): Pt => [oval.rxCm * Math.cos(a), oval.rzCm * Math.sin(a)];
  const normal = (a: number): Pt => {
    const nx = Math.cos(a) / oval.rxCm;
    const nz = Math.sin(a) / oval.rzCm;
    const n = Math.hypot(nx, nz);
    return [nx / n, nz / n];
  };
  /** d cm out from the lawn's edge at angle a, along the outward normal. */
  const beyond = (a: number, d: number): Pt => {
    const [ex, ez] = edge(a);
    const [nx, nz] = normal(a);
    return [ex + nx * d, ez + nz * d];
  };

  /* the path: hugging the lawn from aJoin to aTo, and leading out through the front bed before aJoin */
  const W = kit.pathCm;
  const aFrom = rad(kit.pathFromDeg);
  const aTo = rad(kit.pathToDeg);
  const aJoin = aFrom + rad(30);
  const hug = 6 + W / 2;
  const pathOffset = (a: number) => (a >= aJoin ? hug : hug + (kit.bedCm + 140) * ((aJoin - a) / (aJoin - aFrom)) ** 1.6);
  const centre: Pt[] = [];
  for (let a = aFrom; a <= aTo + 1e-9; a += rad(1)) centre.push(beyond(a, pathOffset(a)));
  const along: number[] = [0];
  for (let i = 1; i < centre.length; i++) along.push(along[i - 1] + Math.hypot(centre[i][0] - centre[i - 1][0], centre[i][1] - centre[i - 1][1]));
  /** Point, unit direction along the path, and unit normal pointing away from the lawn, s cm along the path. */
  const at = (s: number): { p: Pt; t: Pt; n: Pt } => {
    let i = 1;
    while (i < along.length - 1 && along[i] < s) i++;
    const f = Math.min(1, Math.max(0, (s - along[i - 1]) / (along[i] - along[i - 1] || 1)));
    const p: Pt = [centre[i - 1][0] + (centre[i][0] - centre[i - 1][0]) * f, centre[i - 1][1] + (centre[i][1] - centre[i - 1][1]) * f];
    const dx = centre[i][0] - centre[i - 1][0];
    const dz = centre[i][1] - centre[i - 1][1];
    const dl = Math.hypot(dx, dz) || 1;
    const t: Pt = [dx / dl, dz / dl];
    let n: Pt = [t[1], -t[0]];
    if (n[0] * p[0] / oval.rxCm ** 2 + n[1] * p[1] / oval.rzCm ** 2 < 0) n = [-n[0], -n[1]];
    return { p, t, n };
  };
  const pathLen = along[along.length - 1];
  const inner: Pt[] = [];
  const outerEdge: Pt[] = [];
  for (let s = 0; s <= pathLen; s += 12) {
    const { p, n } = at(s);
    inner.push([round(p[0] - n[0] * (W / 2 + 3)), round(p[1] - n[1] * (W / 2 + 3))]);
    outerEdge.push([round(p[0] + n[0] * (W / 2 + 3)), round(p[1] + n[1] * (W / 2 + 3))]);
  }
  // flagstones: random lengths along the path, one or two stones across, with joints between them
  const JOINT = 3;
  const stones: Stone[] = [];
  for (let s = 4; s < pathLen - 20; ) {
    const len = between(45, 85);
    const { p, t, n } = at(s + len / 2);
    const turn = (Math.atan2(t[1], t[0]) * 180) / Math.PI;
    const cuts = rnd() < 0.45 ? [-W / 2, W / 2] : [-W / 2, -W / 2 + W * between(0.35, 0.65), W / 2];
    for (let j = 0; j < cuts.length - 1; j++) {
      const u = (cuts[j] + cuts[j + 1]) / 2;
      stones.push({
        xCm: round(p[0] + n[0] * u),
        zCm: round(p[1] + n[1] * u),
        wCm: round(len - JOINT),
        dCm: round(cuts[j + 1] - cuts[j] - JOINT),
        rotationDeg: round(turn + between(-3, 3)),
      });
    }
    s += len;
  }
  /** Distance from a point to the path's centre line, in cm. */
  const fromPath = (x: number, z: number) => {
    let best = Infinity;
    for (const [px, pz] of centre) best = Math.min(best, Math.hypot(px - x, pz - z));
    return best;
  };

  /* the beds: from the lawn's edge, or from beyond the path where it hugs the lawn */
  const onPathArc = (a: number) => {
    const w = ((a - aJoin) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
    return w <= aTo - aJoin;
  };
  const bedStart = (a: number) => (onPathArc(a) ? 6 + W + 14 : 0);
  const bedDepth = (a: number) => (onPathArc(a) ? kit.bedCm * 0.8 : kit.bedCm);
  const bedInner: Pt[] = [];
  const bedOuter: Pt[] = [];
  for (let i = 0; i <= 180; i++) {
    const a = (i / 180) * Math.PI * 2;
    const p0 = beyond(a, Math.max(0, bedStart(a) - 6));
    const p1 = beyond(a, bedStart(a) + bedDepth(a) + 30);
    bedInner.push([round(p0[0]), round(p0[1])]);
    bedOuter.push([round(p1[0]), round(p1[1])]);
  }

  // arc length round the lawn, to step along it evenly
  const SAMPLES = 720;
  const cum: number[] = [0];
  for (let i = 1; i <= SAMPLES; i++) {
    const [x0, z0] = edge(((i - 1) / SAMPLES) * Math.PI * 2);
    const [x1, z1] = edge((i / SAMPLES) * Math.PI * 2);
    cum.push(cum[i - 1] + Math.hypot(x1 - x0, z1 - z0));
  }
  const perimeter = cum[SAMPLES];
  const angleAt = (len: number) => {
    const l = ((len % perimeter) + perimeter) % perimeter;
    let lo = 0;
    let hi = SAMPLES;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] < l) lo = mid;
      else hi = mid;
    }
    const f = (l - cum[lo]) / (cum[hi] - cum[lo] || 1);
    return ((lo + f) / SAMPLES) * Math.PI * 2;
  };

  const plants: Plant[] = [];
  const inFront = (x: number, z: number) => z < 0 && Math.abs(x) < oval.rxCm * 0.62;
  // tall things only behind and beside the lawn: the camera looks across the front, as in the photo
  const tallAllowed = (a: number) => Math.sin(a) > -0.25;
  const add = (pl: Omit<Plant, "dCm" | "rotationDeg"> & Partial<Pick<Plant, "dCm" | "rotationDeg">>) => {
    if (fromPath(pl.xCm, pl.zCm) < W / 2 + Math.max(30, Math.min(pl.wCm, pl.dCm ?? pl.wCm) * 0.4)) return;
    let hCm = pl.hCm;
    if (inFront(pl.xCm, pl.zCm)) {
      if (pl.kind !== "flower" && pl.kind !== "spike" && pl.kind !== "foliage") return;
      hCm = Math.min(hCm, FRONT_MAX_CM - between(0, 15));
    }
    plants.push({ ...pl, xCm: round(pl.xCm), zCm: round(pl.zCm), wCm: round(pl.wCm), hCm: round(hCm), dCm: round(pl.dCm ?? pl.wCm * between(0.85, 1.1)), rotationDeg: round(pl.rotationDeg ?? between(0, 180)) });
  };
  const leafy = () => pick(c.leaf);

  /* bed rows, from the lawn's edge back: bedding, azaleas, taller azaleas, rhododendrons */
  const rows: { frac: number; place: (a: number, x: number, z: number) => number }[] = [
    {
      frac: 0.1,
      place: (a, x, z) => {
        const side = bedSide(a);
        const r = rnd();
        const w = between(32, 58);
        if (r < 0.22) add({ kind: "foliage", xCm: x, zCm: z, wCm: w, hCm: between(24, 40), colour: pick(c.foliage), leaf: pick(c.foliage) });
        else if (r < 0.36 && (side === "front" || side === "right")) add({ kind: "spike", xCm: x, zCm: z, wCm: between(30, 44), hCm: between(60, 90), colour: pick(c.spikes), leaf: leafy() });
        else add({ kind: "flower", xCm: x, zCm: z, wCm: w, hCm: between(22, 42), colour: pick(kit.beds[side]), leaf: leafy() });
        return w;
      },
    },
    {
      frac: 0.38,
      place: (a, x, z) => {
        const w = between(65, 105);
        if (rnd() < 0.16) add({ kind: "spike", xCm: x, zCm: z, wCm: between(34, 50), hCm: between(80, 120), colour: pick(c.spikes), leaf: leafy() });
        else add({ kind: "flower", xCm: x, zCm: z, wCm: w, hCm: between(45, 85), colour: pick(kit.beds[bedSide(a)]), leaf: leafy() });
        return w;
      },
    },
    {
      frac: 0.66,
      place: (a, x, z) => {
        const w = between(85, 140);
        if (rnd() < 0.12) add({ kind: "foliage", xCm: x, zCm: z, wCm: w * 0.8, hCm: between(60, 90), colour: pick(c.foliage), leaf: pick(c.foliage) });
        else add({ kind: "flower", xCm: x, zCm: z, wCm: w, hCm: between(70, 130), colour: pick(kit.beds[bedSide(a)]), leaf: leafy() });
        return w;
      },
    },
    {
      frac: 0.95,
      place: (a, x, z) => {
        if (!tallAllowed(a)) {
          const w = between(85, 130);
          add({ kind: "flower", xCm: x, zCm: z, wCm: w, hCm: between(70, 95), colour: pick(kit.beds[bedSide(a)]), leaf: leafy() });
          return w;
        }
        const w = between(130, 230);
        const flowering = rnd() < 0.68;
        const leaf = leafy();
        add({ kind: "shrub", xCm: x, zCm: z, wCm: w, hCm: w * between(0.8, 1.2), colour: flowering ? pick(c.rhododendron) : leaf, leaf });
        return w * 0.8;
      },
    },
  ];
  for (const row of rows) {
    for (let len = rnd() * 40; len < perimeter; ) {
      const a = angleAt(len);
      const d = bedStart(a) + row.frac * bedDepth(a) + between(-14, 14);
      const [x, z] = beyond(a, d);
      const w = row.place(a, x, z);
      len += w * between(0.62, 0.82);
    }
  }

  /* clipped hedges behind the side beds */
  const bedEnd = (a: number) => bedStart(a) + bedDepth(a);
  for (const [fromDeg, toDeg] of [
    [-16, 42],
    [140, 196],
  ]) {
    const l0 = cum[Math.round(((((fromDeg % 360) + 360) % 360) / 360) * SAMPLES)];
    let span = cum[Math.round(((((toDeg % 360) + 360) % 360) / 360) * SAMPLES)] - l0;
    if (span < 0) span += perimeter;
    for (let len = 0; len < span; len += 80) {
      const a = angleAt(l0 + len);
      const [x, z] = beyond(a, bedEnd(a) + 70);
      const [nx, nz] = normal(a);
      add({ kind: "hedge", xCm: x, zCm: z, wCm: 112, dCm: 80, hCm: 175, rotationDeg: (Math.atan2(-nx, nz) * 180) / Math.PI, colour: c.hedge, leaf: c.hedge });
    }
  }

  /* feature trees, where the photo has them */
  const feature: { deg: number; kind: PlantKind; h: number; colour: string; out: number }[] = [
    { deg: 150, kind: "maple", h: 480, colour: c.maple, out: 150 },
    { deg: 126, kind: "tree", h: 900, colour: c.lime, out: 420 },
    { deg: 104, kind: "conifer", h: 720, colour: c.conifer, out: 520 },
    { deg: 90, kind: "tree", h: 560, colour: c.blossom, out: 300 },
    { deg: 74, kind: "conifer", h: 640, colour: c.conifer, out: 560 },
    { deg: 60, kind: "tree", h: 620, colour: c.copper, out: 360 },
    { deg: 30, kind: "tree", h: 850, colour: c.leaf[2], out: 330 },
    { deg: 6, kind: "tree", h: 980, colour: c.lime, out: 380 },
    { deg: 174, kind: "tree", h: 820, colour: c.leaf[1], out: 360 },
    { deg: 196, kind: "tree", h: 760, colour: c.leaf[0], out: 320 },
  ];
  for (const f of feature) {
    const a = rad(f.deg);
    const [x, z] = beyond(a, bedEnd(a) + f.out);
    const h = f.h * between(0.92, 1.08);
    const wide = f.kind === "conifer" ? 0.32 : f.kind === "maple" ? 1.15 : 0.7;
    add({ kind: f.kind, xCm: x, zCm: z, wCm: h * wide, hCm: h, colour: f.colour, leaf: f.colour });
  }
  /* the woodland ring further out, so the view never ends in bare ground */
  const ring = (out: number, step: number, hMin: number, hMax: number) => {
    for (let len = rnd() * step; len < perimeter; len += step * between(0.8, 1.2)) {
      const a = angleAt(len);
      if (!tallAllowed(a)) continue;
      const [x, z] = beyond(a, bedEnd(a) + out + between(-120, 120));
      const conifer = rnd() < 0.22;
      const h = between(hMin, hMax) * (conifer ? 0.9 : 1);
      add({ kind: conifer ? "conifer" : "tree", xCm: x, zCm: z, wCm: h * (conifer ? 0.34 : between(0.6, 0.8)), hCm: h, colour: conifer ? c.conifer : pick([...c.leaf, c.lime]), leaf: c.leaf[0] });
    }
  };
  ring(900, 300, 600, 900);
  ring(1400, 420, 800, 1150);
  return { oval, plants, stones, path: { inner, outer: outerEdge }, bed: { inner: bedInner, outer: bedOuter } };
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
