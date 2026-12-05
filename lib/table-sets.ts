import type { Item, Layout, Placement, TableShape } from "./types";
import { areaCentre, clampToArea, type Area } from "./venue-model";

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

export function tablePlacements(layout: Layout, guests: number, area: Area, item = tableSetItem(layout.tableShape)): Placement[] {
  const center = areaCentre(area);
  const columns = Math.max(1, Math.floor(((area.maxX - area.minX) * 100 - (layout.aisle ? 120 : 0)) / (item.widthCm + 45)));
  const sideColumns = Math.max(1, Math.floor(columns / 2));
  const unit = layout.aisle ? sideColumns * 2 : columns;
  return Array.from({ length: tableSetCount(guests, layout.tableShape) }, (_, i) => {
    const saved = layout.tablePlacements?.[i];
    const row = Math.floor(i / unit);
    const column = i % unit;
    const x = layout.aisle
      ? (column % 2 ? 1 : -1) * (65 + item.widthCm / 2 + Math.floor(column / 2) * (item.widthCm + 45))
      : (column - (unit - 1) / 2) * (item.widthCm + 45);
    const z = -area.minZ * 100 - 60 - item.depthCm / 2 - row * (item.depthCm + 55);
    const rotationDeg = saved?.rotationDeg ?? 0;
    const rotated = rotationDeg === 90 || rotationDeg === 270;
    const pos = clampToArea({ w: rotated ? item.depthCm : item.widthCm, d: rotated ? item.widthCm : item.depthCm }, area,
      saved ?? { xCm: center.xCm + x, zCm: z });
    return { id: `table-set-${i}`, itemId: item.id, qty: 1, tint: null, area: area.key, rotationDeg, xCm: Math.round(pos.xCm), zCm: Math.round(pos.zCm) };
  });
}
