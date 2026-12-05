import type { Space } from "./types";
import type { Area } from "./venue-model";

export function defaultPlatform(space: Space, lawn = false): Area {
  const halfWidth = space.widthCm / 200;
  const halfDepth = space.depthCm / 200;
  return { key: lawn ? "lawn" : "floor", label: lawn ? "Lawn" : "Floor", minX: -halfWidth, maxX: halfWidth, minZ: -halfDepth, maxZ: halfDepth, y: 0, estimated: true };
}

export function planAisle(area: Area) {
  return {
    width: Math.min(1.2, (area.maxX - area.minX) / 3),
    length: Math.max(0, area.maxZ - area.minZ - 0.5),
    center: (area.minX + area.maxX) / 2,
  };
}
