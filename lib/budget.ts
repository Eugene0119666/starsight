import type { BudgetLine, Item, WeddingEvent } from "./types";
import { itemQuote } from "./quote";
import { CHAIR_STYLES, chairStyleOf, tableSetCount, tableSetLabel } from "./table-sets";

/** Id of the quote line that follows the table sets (shape, chairs, chair style and how many). */
export const TABLE_SETS_LINE = "table-sets";

/** The table sets as a quote line: how many sets, their wording, and a placeholder rental per set for the chair style. */
export function tableSetsLine(e: Pick<WeddingEvent, "guests" | "layout">): BudgetLine {
  return {
    id: TABLE_SETS_LINE, category: "Furniture", item: tableSetLabel(e.layout), vendor: "",
    qty: tableSetCount(e.guests, e.layout.tableShape, e.layout.seats), unitCost: chairStyleOf(e.layout.chairStyle).setRm, status: "Estimate",
  };
}

/**
 * Keeps the table sets line in step with the layout: its wording and count always, and its price when it is still a
 * placeholder (one of the chair styles' estimates). A price the planner typed stays. Returns null when nothing changes.
 */
export function syncTableSetsLine(e: Pick<WeddingEvent, "guests" | "layout" | "lines">): BudgetLine[] | null {
  const i = e.lines.findIndex((l) => l.id === TABLE_SETS_LINE);
  if (i < 0) return null;
  const line = e.lines[i];
  const want = tableSetsLine(e);
  const placeholder = CHAIR_STYLES.some((c) => c.setRm === line.unitCost);
  const next = { ...line, item: want.item, qty: want.qty, unitCost: placeholder ? want.unitCost : line.unitCost };
  if (next.item === line.item && next.qty === line.qty && next.unitCost === line.unitCost) return null;
  return e.lines.map((l, k) => (k === i ? next : l));
}

const id = () => Math.random().toString(36).slice(2, 9);

/** Starting estimate lines. Every figure is a placeholder until a vendor quotes. */
export function defaultLines(e: Pick<WeddingEvent, "guests" | "venueType" | "layout">): BudgetLine[] {
  const tables = tableSetCount(e.guests, e.layout.tableShape, e.layout.seats);
  const lines: BudgetLine[] = [
    { id: id(), category: "Venue", item: "Venue rental", vendor: "", qty: 1, unitCost: e.venueType === "Dewan" ? 3000 : e.venueType === "Ballroom" ? 12000 : 6000, status: "Estimate" },
    { id: id(), category: "Catering", item: "Catering per guest", vendor: "", qty: e.guests, unitCost: 55, status: "Estimate" },
    tableSetsLine(e),
    {
      id: id(),
      category: "Decor",
      item: e.layout.focal === "pelamin" ? "Pelamin set-up" : e.layout.focal === "arch" ? "Floral arch" : "Stage & backdrop",
      vendor: "",
      qty: 1,
      unitCost: e.layout.focal === "pelamin" ? 6000 : 3500,
      status: "Estimate",
    },
    { id: id(), category: "Decor", item: "Table centrepieces", vendor: "", qty: tables, unitCost: e.layout.florals === "lush" ? 120 : 60, status: "Estimate" },
    { id: id(), category: "Decor", item: "Aisle florals & runner", vendor: "", qty: 1, unitCost: e.layout.aisle ? 1500 : 0, status: "Estimate" },
    { id: id(), category: "Lighting", item: e.layout.lighting === "fairy" ? "Fairy-light canopy" : "Ambient lighting", vendor: "", qty: 1, unitCost: e.layout.lighting === "fairy" ? 2500 : 1500, status: "Estimate" },
    { id: id(), category: "Media", item: "Photography & video", vendor: "", qty: 1, unitCost: 5000, status: "Estimate" },
  ];
  if (e.venueType === "Garden" || e.venueType === "Beach") {
    lines.splice(1, 0, { id: id(), category: "Venue", item: "Canopy / tentage", vendor: "", qty: 1, unitCost: 4000, status: "Estimate" });
  }
  return lines;
}

export function newLine(): BudgetLine {
  return { id: id(), category: "Other", item: "", vendor: "", qty: 1, unitCost: 0, status: "Estimate" };
}

/**
 * Event totals in RM. Sums are taken in integer sen so they do not drift.
 * Vendor items placed in the Items step (plus delivery) count as "Quoted": the price is the vendor's own.
 */
export function totals(e: Pick<WeddingEvent, "lines" | "budget" | "guests" | "placements" | "deliverySen">, items: Item[] = []) {
  const sen = (l: BudgetLine) => Math.round(l.qty * l.unitCost * 100);
  const sum = (f: (l: BudgetLine) => boolean) => e.lines.filter(f).reduce((s, l) => s + sen(l), 0);
  const itemsSen = itemQuote(e, items).totalSen;
  const linesSen = sum(() => true);
  const confirmedSen = sum((l) => l.status === "Confirmed");
  const quotedSen = sum((l) => l.status === "Quoted") + itemsSen;
  const totalSen = linesSen + itemsSen;
  const total = totalSen / 100;
  return {
    total,
    items: itemsSen / 100,
    confirmed: confirmedSen / 100,
    quoted: quotedSen / 100,
    estimate: (totalSen - confirmedSen - quotedSen) / 100,
    perGuest: e.guests > 0 ? total / e.guests : null,
    remaining: e.budget !== null ? e.budget - total : null,
    usage: e.budget ? total / e.budget : null,
  };
}

export function rm(n: number | null | undefined, digits = 0): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  const s = Math.abs(n).toLocaleString("en-MY", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${n < 0 ? "−" : ""}RM ${s}`;
}
