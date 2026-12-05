export type VenueType = "Ballroom" | "Garden" | "Dewan" | "Beach";
export const VENUES: VenueType[] = ["Ballroom", "Garden", "Dewan", "Beach"];

export type StyleId = "malay" | "chinese" | "garden" | "minimal" | "boho";

export type TableShape = "round" | "long";
export type Focal = "pelamin" | "arch" | "stage";
export type Lighting = "warm" | "fairy" | "candle";
export type Florals = "light" | "lush";

export interface Layout {
  tableShape: TableShape;
  focal: Focal;
  aisle: boolean;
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
  /** 4 colours: base, cloth, florals, accent */
  palette: [string, string, string, string];
  notes: string;
  referenceImage: string | null;
  step: 1 | 2 | 3 | 4;
  concept: Concept | null;
  layout: Layout;
  /** Views captured from the 3D layout (JPEG data URLs) */
  shots: string[];
  lines: BudgetLine[];
  share: { slug: string; published: boolean; showBudget: boolean };
  feedback: Feedback[];
  createdAt: number;
  updatedAt: number;
}
