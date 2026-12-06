import type { VenuePieces } from "./venue-kit";
export type VenueType = "Ballroom" | "Garden" | "Dewan" | "Beach";
export const VENUES: VenueType[] = ["Ballroom", "Garden", "Dewan", "Beach"];

export type StyleId = "malay" | "chinese" | "garden" | "minimal" | "boho";
/** What the event is (Eugene, 6 Dec): picked in step 1, sent to Suggest layouts. Missing = wedding. */
export type EventType = "wedding" | "engagement" | "birthday" | "corporate" | "other";

export type TableShape = "round" | "long";
export type ChairStyle = "banquet" | "chiavari" | "crossback";
export type Focal = "pelamin" | "arch" | "stage";
export type Lighting = "warm" | "fairy" | "candle";
export type Florals = "light" | "lush";

export interface Layout {
  tableShape: TableShape;
  /** Chairs at each table set; unset means the usual 10 (round) or 12 (rectangle). */
  seats?: number;
  /** Chair style for the table sets; unset means banquet chairs with covers. */
  chairStyle?: ChairStyle;
  focal: Focal;
  aisle: boolean;
  chairs?: boolean;
  tablePlacements?: Pick<Placement, "xCm" | "zCm" | "rotationDeg">[];
  florals: Florals;
  lighting: Lighting;
}

export interface ConceptElement {
  name: string;
  note: string;
}

export interface Concept {
  headline: string;
  mood: string;
  elements: ConceptElement[];
}

/** Workspace steps: 1 Brief & space, 2 Concept, 3 Items, 4 Layout, 5 Quote & share. */
export type Step = 1 | 2 | 3 | 4 | 5;

export type LineStatus = "Estimate" | "Quoted" | "Confirmed";

export interface BudgetLine {
  id: string;
  category: string;
  item: string;
  vendor: string;
  qty: number;
  unitCost: number;
  status: LineStatus;
}

export interface Feedback {
  at: number;
  name: string;
  decision: "approve" | "changes";
  note: string;
  /** Published proposal revision this response applies to. */
  revision?: number;
}

/** Physical space the items must fit in. Sizes in cm. For a round table, width is the diameter and height is the allowed height above the table. */
export type SpaceKind = "room" | "stage" | "table";
export const SPACE_KINDS: { v: SpaceKind; label: string }[] = [
  { v: "room", label: "Room" },
  { v: "stage", label: "Stage wall" },
  { v: "table", label: "Round table" },
];

export interface Space {
  kind: SpaceKind;
  widthCm: number;
  depthCm: number;
  heightCm: number;
  /** Venue look for a room: a hall built from separate Hi3D elements (lib/venue-kit). Missing or null = plain room. */
  kit?: "village-hall" | "flower-garden" | null;
  /**
   * Venue look for a room: the whole venue as one GLB (a built-in path or "asset:…"), scaled to the measured width
   * (lib/venue-model). Takes the place of the kit when set. Missing or null = no venue model.
   */
  venueModel?: string | null;
  /**
   * Venue look for a room: a hall or garden Claude vision read from a photo, drawn by the kit's code with Claude's
   * settings (lib/venue-kit piecesKit). Wins over `kit`; a venue model wins over it. Missing or null = none.
   */
  pieces?: VenuePieces | null;
}

/** review = waiting for the vendor's check; needs-model = shape is wrong, regenerate with Hi3D and replace the GLB (part B). */
export type ItemStatus = "review" | "approved" | "rejected" | "needs-model";
export type PriceUnit = "rent" | "sale";

/** A vendor's real item. Only approved items can be placed in an event. */
export interface Item {
  id: string;
  name: string;
  vendor: string;
  category: string;
  widthCm: number;
  depthCm: number;
  heightCm: number;
  /** Price per unit in integer sen (RM 1 = 100 sen). */
  priceSen: number;
  priceUnit: PriceUnit;
  colours: string[];
  /** Vendor photo (data URL) or a path under /public. */
  photo: string | null;
  /** Hi3D model saved under public/models, e.g. "/models/arch.glb". Loaded by the 3D viewer (part B). */
  modelUrl: string | null;
  status: ItemStatus;
  note: string;
  createdAt: number;
  reviewedAt: number | null;
}

export type Rotation = 0 | 90 | 180 | 270;

/** One item placed in an event's space. Position is the item's centre, in cm from the centre of the space (x to the right, z towards the back). */
export interface Placement {
  id: string;
  itemId: string;
  qty: number;
  xCm: number;
  zCm: number;
  rotationDeg: Rotation;
  /** Optional colour tint for the 3D viewer (part B). null = original colours. */
  tint: string | null;
  /** Area of the venue model the item stands on ("floor", "stage", "lawn"). Missing or null = the floor. */
  area?: string | null;
}

export interface Theme {
  name: string;
  palette: [string, string, string, string];
}

export interface WeddingEvent {
  id: string;
  /** e.g. "Aisyah & Daniel" */
  couple: string;
  date: string; // yyyy-mm-dd or ""
  venueType: VenueType;
  venueName: string;
  guests: number;
  /** Client's total budget, MYR */
  budget: number | null;
  style: StyleId;
  eventType?: EventType;
  /** 4 colours: base, cloth, florals, accent */
  palette: [string, string, string, string];
  notes: string;
  referenceImage: string | null;
  step: Step;
  concept: Concept | null;
  layout: Layout;
  /** Views captured from the 3D layout (JPEG data URLs) */
  shots: string[];
  lines: BudgetLine[];
  space: Space;
  placements: Placement[];
  /** Delivery and setup fee for the vendor items, integer sen. */
  deliverySen: number;
  /** Colour themes offered to the client. */
  themes: Theme[];
  share: { slug: string; published: boolean; showBudget: boolean; publishedAt: number | null };
  feedback: Feedback[];
  createdAt: number;
  updatedAt: number;
}
