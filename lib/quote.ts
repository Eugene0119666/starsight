import type { Item, Placement, PriceUnit, WeddingEvent } from "./types";

/** Money for the vendor-item quote is held in integer sen (RM 1 = 100 sen) so totals never drift. */

export const toSen = (rm: number): number => Math.round(rm * 100);

export function fmtSen(sen: number | null | undefined): string {
  if (sen === null || sen === undefined || !Number.isFinite(sen)) return "—";
  const whole = sen % 100 === 0;
  const s = (Math.abs(sen) / 100).toLocaleString("en-MY", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
  return `${sen < 0 ? "−" : ""}RM ${s}`;
}

export interface ItemLine {
  itemId: string;
  name: string;
  vendor: string;
  priceUnit: PriceUnit;
  qty: number;
  unitSen: number;
  subtotalSen: number;
}

export interface ItemQuote {
  lines: ItemLine[];
  itemsSen: number;
  deliverySen: number;
  totalSen: number;
}

/** One line per item, quantities summed across its placements, in the order items were first placed. */
export function itemLines(placements: Placement[], items: Item[]): ItemLine[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const lines = new Map<string, ItemLine>();
  for (const p of placements) {
    const it = byId.get(p.itemId);
    const qty = Math.max(0, Math.floor(p.qty));
    if (!it || qty === 0) continue;
    const prev = lines.get(it.id);
    if (prev) {
      prev.qty += qty;
      prev.subtotalSen = prev.qty * prev.unitSen;
    } else {
      lines.set(it.id, { itemId: it.id, name: it.name, vendor: it.vendor, priceUnit: it.priceUnit, qty, unitSen: it.priceSen, subtotalSen: qty * it.priceSen });
    }
  }
  return [...lines.values()];
}

export function itemQuote(e: Pick<WeddingEvent, "placements" | "deliverySen">, items: Item[]): ItemQuote {
  const lines = itemLines(e.placements, items);
  const itemsSen = lines.reduce((s, l) => s + l.subtotalSen, 0);
  const deliverySen = lines.length > 0 ? Math.max(0, Math.round(e.deliverySen)) : 0;
  return { lines, itemsSen, deliverySen, totalSen: itemsSen + deliverySen };
}
