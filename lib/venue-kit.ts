import type { Space } from "./types";

/**
 * A venue put together from separate pieces instead of one scan.
 *
 * One photo of a hall, given to Hi3D whole, comes back as a single fused mesh with no scale and a bumpy floor, so
 * nothing can be measured against it. Here the photo is split into its elements first. Each element gets its own
 * Hi3D model (stage end, window, roof truss), and code puts them around a flat floor drawn at the measured size:
 * walls where the room ends, a truss every bay, a window in every bay. The fit check still uses the typed sizes.
 *
 * Pure functions (no three.js), so the layout can be tested.
 */

export type KitId = "village-hall";
export type KitElementId = "stage-end" | "window" | "truss";

export interface KitElement {
  id: KitElementId;
  name: string;
  /** Hi3D model under public/venues, or null while it has none (a simple stand-in shape is drawn). */
  modelUrl: string | null;
}

export interface VenueKit {
  id: KitId;
  name: string;
  /** Starting sizes in cm. Height is the clear height under the roof beams. Always editable. */
  space: { widthCm: number; depthCm: number; heightCm: number };
  /** How the starting sizes were found, shown to the planner. */
  sizeNote: string;
  elements: Record<KitElementId, KitElement>;
  /** Roof rise from the top of the walls to the ridge, as a share of the room's width. */
  roofRise: number;
  /** Target length of one bay (truss to truss), cm. */
  bayCm: number;
  window: { widthCm: number; heightCm: number; sillCm: number };
  colours: { floor: string; line: string; wall: string; dado: string; skirting: string; timber: string; roof: string };
}

/** Badminton court, BWF Laws of Badminton: 13.40 m × 6.10 m outside the lines, lines 40 mm wide. */
export const COURT = { lengthCm: 1340, widthCm: 610, lineCm: 4, singlesInsetCm: 46, shortServiceCm: 198, longServiceInsetCm: 76 };

export const VILLAGE_HALL: VenueKit = {
  id: "village-hall",
  name: "Village hall",
  space: { widthCm: 850, depthCm: 1650, heightCm: 320 },
  sizeNote: "Estimated from the badminton court painted on the floor in the photo (13.4 × 6.1 m). Measure the hall before you rely on it.",
  elements: {
    "stage-end": { id: "stage-end", name: "Stage end wall", modelUrl: null },
    window: { id: "window", name: "Window with curtains", modelUrl: null },
    truss: { id: "truss", name: "Roof truss", modelUrl: null },
  },
  roofRise: 0.35,
  bayCm: 330,
  window: { widthCm: 115, heightCm: 150, sillCm: 95 },
  colours: { floor: "#cf9a4f", line: "#f4f1e8", wall: "#f3e2a8", dado: "#ebd590", skirting: "#f3f0e6", timber: "#7b4a28", roof: "#99603a" },
};

export const KITS: Record<KitId, VenueKit> = { "village-hall": VILLAGE_HALL };

/** The kit a space uses, or null. Only rooms have one. */
export function kitOf(space: Pick<Space, "kind" | "kit">): VenueKit | null {
  return space.kind === "room" && space.kit ? (KITS[space.kit] ?? null) : null;
}

export function kitSpace(kit: VenueKit): Space {
  return { kind: "room", ...kit.space, kit: kit.id };
}

/** Roof rise in cm for a room of this width. */
export const roofRiseCm = (kit: VenueKit, space: Pick<Space, "widthCm">) => Math.round(space.widthCm * kit.roofRise);

/** Number of bays along the room: one truss between each pair. */
export const bayCount = (kit: VenueKit, space: Pick<Space, "depthCm">) => Math.max(1, Math.round(space.depthCm / kit.bayCm));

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
export function kitParts(kit: VenueKit, space: Pick<Space, "widthCm" | "depthCm" | "heightCm">): KitPart[] {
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

const round = (n: number) => Math.round(n * 10) / 10;
