import type { Focal, Layout, StyleId, VenueType, WeddingEvent } from "./types";

export const BRAND = "ProtoDrop"; // product name — change here
/** Demo planner business shown in the sidebar and as the default sender of client messages. */
export const STUDIO = "Studio Bunga";

export interface StylePreset {
  id: StyleId;
  label: string;
  short: string;
  palette: [string, string, string, string];
  focal: Focal;
  layout: Partial<Layout>;
}

export const STYLES: StylePreset[] = [
  {
    id: "malay",
    label: "Traditional Malay",
    short: "Pelamin, songket gold, emerald",
    palette: ["#1f4d3a", "#f3ead7", "#d9b26a", "#b8862f"],
    focal: "pelamin",
    layout: { tableShape: "round", florals: "lush", lighting: "warm" },
  },
  {
    id: "chinese",
    label: "Chinese banquet",
    short: "Red & gold, round tables, stage",
    palette: ["#7a1d1d", "#f6efe2", "#c8323a", "#c9a24a"],
    focal: "stage",
    layout: { tableShape: "round", florals: "light", lighting: "warm" },
  },
  {
    id: "garden",
    label: "Garden romance",
    short: "Sage, blush, floral arch",
    palette: ["#6f8063", "#f7f2ea", "#e6b8b0", "#c9b07a"],
    focal: "arch",
    layout: { tableShape: "long", florals: "lush", lighting: "fairy" },
  },
  {
    id: "minimal",
    label: "Modern minimal",
    short: "Ivory, black, clean lines",
    palette: ["#2b2b2a", "#f4f1ec", "#ffffff", "#9a8f80"],
    focal: "stage",
    layout: { tableShape: "long", florals: "light", lighting: "candle" },
  },
  {
    id: "boho",
    label: "Rustic boho",
    short: "Terracotta, pampas, wood",
    palette: ["#7b4a2e", "#efe5d4", "#d9a066", "#b5643c"],
    focal: "arch",
    layout: { tableShape: "long", florals: "lush", lighting: "candle" },
  },
];

export const styleOf = (id: StyleId) => STYLES.find((s) => s.id === id) ?? STYLES[0];

const venueLine: Record<VenueType, string> = {
  Ballroom: "a hotel ballroom",
  Garden: "an open garden",
  Dewan: "a community dewan",
  Beach: "a beachfront lawn",
};

/** Template concept. M2 can replace with an AI call via /api/render — same shape. */
export function makeConcept(e: Pick<WeddingEvent, "couple" | "style" | "venueType" | "guests" | "notes">, variant = 0) {
  const s = styleOf(e.style);
  const who = e.couple.trim() || "the couple";
  const tables = Math.ceil(e.guests / 10);
  const focalName = { pelamin: "Pelamin", arch: "Floral arch", stage: "Stage & backdrop" }[s.focal];
  const moods = [
    `Set in ${venueLine[e.venueType]}: ${s.short.toLowerCase()}, warm and welcoming for ${e.guests} guests.`,
    `A calm, photograph-ready ${s.label.toLowerCase()} setting in ${venueLine[e.venueType]}, built around one strong focal point and soft light.`,
  ];
  return {
    headline: variant % 2 ? `${who} · ${s.label}` : `${s.label} for ${who}`,
    mood: moods[variant % 2] + (e.notes.trim() ? ` Client notes: ${e.notes.trim()}` : ""),
    elements: [
      { name: focalName, note: s.focal === "pelamin" ? "Raised dais with bridal seats, gold-trimmed backdrop." : "Centre of the room, faces the main entrance." },
      { name: "Aisle", note: "Runner from the entrance to the focal point, florals along both sides." },
      { name: "Guest tables", note: `About ${tables} tables of 10, cloth in the palette’s ivory tone.` },
      { name: "Centrepieces", note: "Low arrangements so guests can see across the table." },
      { name: "Lighting", note: "Warm light on the focal point; softer light over tables." },
    ],
  };
}
