import type { Item, Layout, Placement, TableShape } from "./types";
import { areaCentre, clampToArea, type Area } from "./venue-model";
import { depth, shapeOf, type Shape } from "./overlap";

export const TABLE_SET_ID = "layout-table-set";
export const seatsPerSet = (shape: TableShape) => shape === "long" ? 12 : 10;
export const tableSetCount = (guests: number, shape: TableShape) => Math.ceil(Math.max(0, Math.min(1000, guests)) / seatsPerSet(shape));

export function tableSetItem(shape: TableShape): Item {
  return {
    id: TABLE_SET_ID, name: shape === "long" ? "Rectangle table + 12 chairs" : "Round table + 10 chairs",
    vendor: "", category: shape === "long" ? "Rectangle table set" : "Round table set",
    widthCm: shape === "long" ? 385 : 295, depthCm: shape === "long" ? 225 : 295, heightCm: 95,
    priceSen: 0, priceUnit: "rent", colours: ["#e2d4bb"], photo: null, modelUrl: null,
    status: "approved", note: "", createdAt: 0, reviewedAt: null,
  };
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
export function tableRoom(layout: Layout, area: Area, item = tableSetItem(layout.tableShape), keepClear: Shape[] = []): number {
  return freeCells(layout, area, item, keepClear).cells.length;
}

/**
 * Where each table set stands. A set the planner moved keeps its saved spot; the others fill the grid from the back,
 * around the décor in keepClear. Sets that find no free cell are pushed to the front edge (they overlap, and the
 * overlap check says so).
 */
export function tablePlacements(layout: Layout, guests: number, area: Area, item = tableSetItem(layout.tableShape), keepClear: Shape[] = []): Placement[] {
  const count = tableSetCount(guests, layout.tableShape);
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
