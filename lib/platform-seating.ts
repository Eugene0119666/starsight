import type { Space } from "./types";
import type { Area } from "./venue-model";

export function defaultPlatform(space: Space, lawn = false): Area {
  const halfWidth = space.widthCm / 200;
  const halfDepth = space.depthCm / 200;
  return { key: lawn ? "lawn" : "floor", label: lawn ? "Lawn" : "Floor", minX: -halfWidth, maxX: halfWidth, minZ: -halfDepth, maxZ: halfDepth, y: 0, estimated: true };
}

export function planSeating(area: Area, guests: number, aisle: boolean) {
  const width = area.maxX - area.minX;
  const length = area.maxZ - area.minZ;
  const center = (area.minX + area.maxX) / 2;
  const aisleWidth = aisle ? Math.min(1.2, width / 3) : 0;
  const chairWidth = 0.57;
  const columns = Math.max(0, Math.floor((width - 0.6 - aisleWidth) / chairWidth));
  const rows = Math.max(0, Math.floor((length - 1.2) / 0.8));
  const left = Math.floor(columns / 2);
  const chairs = Array.from({ length: Math.min(Math.max(0, Math.floor(guests)), rows * columns) }, (_, i) => {
    const col = i % columns;
    const offset = (col - left + 0.5) * chairWidth;
    return { x: center + offset + (col < left ? -1 : 1) * aisleWidth / 2, z: area.minZ + 0.8 + Math.floor(i / columns) * 0.8 };
  });
  return { chairs, aisleWidth, aisleLength: Math.max(0, length - 0.5), center };
}
