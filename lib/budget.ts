import type { BudgetLine, Item, WeddingEvent } from "./types";
import { itemQuote } from "./quote";

const id = () => Math.random().toString(36).slice(2, 9);

/** Starting estimate lines. Every figure is a placeholder until a vendor quotes. */
export function defaultLines(e: Pick<WeddingEvent, "guests" | "venueType" | "layout">): BudgetLine[] {
  const tables = Math.ceil(e.guests / 10);
  const lines: BudgetLine[] = [
    { id: id(), category: "Venue", item: "Venue rental", vendor: "", qty: 1, unitCost: e.venueType === "Dewan" ? 3000 : e.venueType === "Ballroom" ? 12000 : 6000, status: "Estimate" },
    { id: id(), category: "Catering", item: "Catering per guest", vendor: "", qty: e.guests, unitCost: 55, status: "Estimate" },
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
