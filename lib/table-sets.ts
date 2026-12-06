import type { ChairStyle, Item, Layout, Placement, TableShape } from "./types";
import { areaCentre, clampToArea, type Area } from "./venue-model";
import { depth, shapeOf, type Shape } from "./overlap";

export const TABLE_SET_ID = "layout-table-set";

/** Chairs a table set can have, per table shape. The first default is the usual one. */
export const SEAT_OPTIONS: Record<TableShape, number[]> = { round: [8, 10, 12], long: [8, 10, 12, 14] };
const DEFAULT_SEATS: Record<TableShape, number> = { round: 10, long: 12 };

/**
 * Chair styles. setRm is a placeholder rental estimate for one table set (table, cloth and its chairs) used for the
 * starting quote line; the planner replaces it with the vendor's price.
 */
export const CHAIR_STYLES: { id: ChairStyle; name: string; colour: string; setRm: number }[] = [
  { id: "banquet", name: "Banquet chairs with covers", colour: "#efe8da", setRm: 80 },
  { id: "chiavari", name: "Gold Chiavari chairs", colour: "#c9a24a", setRm: 150 },
  { id: "crossback", name: "Wooden cross-back chairs", colour: "#8a6a4a", setRm: 180 },
];
export const chairStyleOf = (id: ChairStyle | undefined) => CHAIR_STYLES.find((c) => c.id === id) ?? CHAIR_STYLES[0];

/** Tablecloth colour of every table set. */
const CLOTH = "#e2d4bb";

export const seatsPerSet = (shape: TableShape, seats?: number) =>
  seats !== undefined && SEAT_OPTIONS[shape].includes(seats) ? seats : DEFAULT_SEATS[shape];
export const tableSetCount = (guests: number, shape: TableShape, seats?: number) =>
  Math.ceil(Math.max(0, Math.min(1000, guests)) / seatsPerSet(shape, seats));

/** Round table radius (m) for its chairs, and the long table's length (m): 53 cm a chair along each side. */
export const roundTableRadius = (seats: number) => (seats <= 8 ? 0.76 : seats <= 10 ? 0.91 : 1.07);
export const longTableLength = (seats: number) => Math.ceil(seats / 2) * 0.53 + 0.04;

export function tableSetItem(shape: TableShape, seats?: number, chairStyle?: ChairStyle): Item {
  const n = seatsPerSet(shape, seats);
  const chair = chairStyleOf(chairStyle);
  const widthCm = shape === "long"
    ? Math.round((longTableLength(n) + 0.63) * 100)
    : Math.round(2 * (roundTableRadius(n) + 0.26 + 0.22) * 100) + 17;
  return {
    id: TABLE_SET_ID, name: `${shape === "long" ? "Rectangle" : "Round"} table + ${n} chairs`,
    vendor: "", category: shape === "long" ? "Rectangle table set" : "Round table set",
    widthCm, depthCm: shape === "long" ? 225 : widthCm, heightCm: 95,
    priceSen: 0, priceUnit: "rent", colours: [CLOTH, chair.colour], photo: null, modelUrl: null,
    status: "approved", note: chair.name, createdAt: 0, reviewedAt: null,
  };
}

/** The table set item for an event's layout. */
export const layoutTableItem = (layout: Pick<Layout, "tableShape" | "seats" | "chairStyle">) =>
  tableSetItem(layout.tableShape, layout.seats, layout.chairStyle);

/** Quote wording for the table sets, e.g. "Round table + 10 gold Chiavari chairs". */
export function tableSetLabel(layout: Pick<Layout, "tableShape" | "seats" | "chairStyle">): string {
  const chair = chairStyleOf(layout.chairStyle).name;
  return `${layout.tableShape === "long" ? "Rectangle" : "Round"} table + ${seatsPerSet(layout.tableShape, layout.seats)} ${chair.charAt(0).toLowerCase()}${chair.slice(1)}`;
}

/** Gap kept between an automatically placed table set and the décor already standing there (pelamin, arch, stands). */
const DECOR_GAP_CM = 30;

/** The table set grid: cell k of the rows that start at the back of the area and go towards the front. */
function grid(layout: Layout, area: Area, item: Item) {
  const center = areaCentre(area);
  const columns = Math.max(1, Math.floor(((area.maxX - area.minX) * 100 - (layout.aisle ? 120 : 0)) / (item.widthCm + 45)));
  const sideColumns = Math.max(1, Math.floor(columns / 2));
  const unit = layout.aisle ? sideColumns * 2 : columns;
  const frontCm = -area.maxZ * 100;
  const cellAt = (k: number) => {
    const row = Math.floor(k / unit);
    const column = k % unit;
    const x = layout.aisle
      ? (column % 2 ? 1 : -1) * (65 + item.widthCm / 2 + Math.floor(column / 2) * (item.widthCm + 45))
      : (column - (unit - 1) / 2) * (item.widthCm + 45);
    const z = -area.minZ * 100 - 60 - item.depthCm / 2 - row * (item.depthCm + 55);
    return { xCm: center.xCm + x, zCm: z, inside: z - item.depthCm / 2 >= frontCm - 1 };
  };
  return { cellAt };
}

/**
 * Free grid cells for table sets, in order, skipping cells where décor already stands (keepClear: shapes on this area).
 * `upTo` stops early; `last` is the index of the last cell looked at, for placing sets that found no free cell.
 */
function freeCells(layout: Layout, area: Area, item: Item, keepClear: Shape[], upTo = Infinity) {
  const { cellAt } = grid(layout, area, item);
  const cells: { xCm: number; zCm: number }[] = [];
  let k = 0;
  for (; k < 2000 && cells.length < upTo; k++) {
    const c = cellAt(k);
    if (!c.inside) break;
    const shape = shapeOf(item, { id: "cell", xCm: c.xCm, zCm: c.zCm, rotationDeg: 0, area: area.key });
    if (keepClear.some((d) => depth(shape, d) > -DECOR_GAP_CM)) continue;
    cells.push({ xCm: c.xCm, zCm: c.zCm });
  }
  return { cells, last: k, cellAt };
}

/** How many table sets fit on the area around the décor, with the usual spacing. */
export function tableRoom(layout: Layout, area: Area, item = layoutTableItem(layout), keepClear: Shape[] = []): number {
  return freeCells(layout, area, item, keepClear).cells.length;
}

/**
 * Where each table set stands. A set the planner moved keeps its saved spot; the others fill the grid from the back,
 * around the décor in keepClear. Sets that find no free cell are pushed to the front edge (they overlap, and the
 * overlap check says so).
 */
export function tablePlacements(layout: Layout, guests: number, area: Area, item = layoutTableItem(layout), keepClear: Shape[] = []): Placement[] {
  const count = tableSetCount(guests, layout.tableShape, layout.seats);
  const { cells, last, cellAt } = freeCells(layout, area, item, keepClear, count);
  return Array.from({ length: count }, (_, i) => {
    const saved = layout.tablePlacements?.[i];
    const cell = cells[i] ?? cellAt(last + (i - cells.length));
    const rotationDeg = saved?.rotationDeg ?? 0;
    const rotated = rotationDeg === 90 || rotationDeg === 270;
    const pos = clampToArea({ w: rotated ? item.depthCm : item.widthCm, d: rotated ? item.widthCm : item.depthCm }, area,
      saved ?? { xCm: cell.xCm, zCm: cell.zCm });
    return { id: `table-set-${i}`, itemId: item.id, qty: 1, tint: null, area: area.key, rotationDeg, xCm: Math.round(pos.xCm), zCm: Math.round(pos.zCm) };
  });
}
