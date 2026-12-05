import { seedItems } from "./seed";
import type { Item, Placement, Rotation, Space } from "./types";
import { SAMPLE_HALL } from "./venue-model";

/**
 * The decorated hall on the Overview: the village hall from one photo (sample-hall.glb), dressed with the built-in
 * Hi3D catalogue. Fixed, so every planner sees the same example whatever is in their own workspace.
 * Coordinates are StarSight centimetres: x across the hall, z towards the stage (stage end at z ≈ +630).
 */

export const SHOWCASE_SPACE: Space = { kind: "room", ...SAMPLE_HALL.space, venueModel: SAMPLE_HALL.url };

/**
 * Camera for the still and the live view: above the entrance, a little to the right, looking at the pelamin. Dragging keeps
 * it above the walls and on the guests' side, so the stage end is never seen from behind.
 */
export const SHOWCASE_POSE = { position: [5.5, 6.8, 7.0] as [number, number, number], target: [0.25, 0.6, -2.5] as [number, number, number], maxPolarDeg: 62, azimuthDeg: [-65, 70] as [number, number] };

/** The still shown before the live 3D loads. Rendered from this same scene (scripts/render-showcase.mjs). */
export const SHOWCASE_POSTER = { src: "/showcase/overview-hall.webp", width: 1600, height: 1100 };

const TABLE = "it-hi3d-round-banquet-table";
const CHAIR = "it-hi3d-white-tiffany-chair";

let n = 0;
const at = (itemId: string, xCm: number, zCm: number, rotationDeg: Rotation = 0, tint: string | null = null, area: string | null = null): Placement =>
  ({ id: `show-${n++}`, itemId, qty: 1, xCm, zCm, rotationDeg, tint, area });

/** Emerald and gold, the Malay palette (lib/styles). */
const GOLD = "#c9a24a";
const IVORY = "#f3ead7";
const BLUSH = "#e9c3b5";

/** A round table with a chair on each side, facing it. The chair model faces the guests at 0°, so the far one keeps 0°. */
function tableSet(xCm: number, zCm: number): Placement[] {
  const r = 128;
  return [
    at(TABLE, xCm, zCm, 0, IVORY),
    at(CHAIR, xCm, zCm + r, 0, GOLD),
    at(CHAIR, xCm, zCm - r, 180, GOLD),
    at(CHAIR, xCm + r, zCm, 90, GOLD),
    at(CHAIR, xCm - r, zCm, 270, GOLD),
  ];
}

export const SHOWCASE_PLACEMENTS: Placement[] = [
  // the pelamin in front of the stage, a balloon arch behind it on the stage, gold balloon columns either side
  at("it-pelamin", 0, 495),
  at("it-hi3d-organic-balloon-arch", 0, 672, 0, BLUSH, "stage"),
  at("it-hi3d-crystal-floor-light", -212, 672, 0, GOLD, "stage"),
  at("it-hi3d-crystal-floor-light", 212, 672, 0, GOLD, "stage"),
  at("it-hi3d-tall-balloon-column", -250, 500, 0, GOLD),
  at("it-hi3d-tall-balloon-column", 250, 500, 0, GOLD),
  // crystal stands along the aisle, from the pelamin to the door
  ...[300, 20, -350].flatMap((z) => [at("it-hi3d-crystal-floor-light", -74, z, 0, GOLD), at("it-hi3d-crystal-floor-light", 74, z, 0, GOLD)]),
  // guest tables either side of the aisle
  ...[140, -180, -520].flatMap((z) => [...tableSet(-252, z), ...tableSet(252, z)]),
  // cake and welcome sign by the door
  at("it-hi3d-two-tier-wedding-cake", -330, -668),
  at("it-hi3d-wooden-welcome-easel", 120, -670),
];

const used = new Set(SHOWCASE_PLACEMENTS.map((p) => p.itemId));
export const SHOWCASE_ITEMS: Item[] = seedItems().filter((i) => used.has(i.id));
