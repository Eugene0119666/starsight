import { existsSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { checkFit, footprint } from "@/lib/fit";
import { SHOWCASE_ITEMS, SHOWCASE_PLACEMENTS, SHOWCASE_POSTER, SHOWCASE_SPACE } from "@/lib/showcase";

const byId = new Map(SHOWCASE_ITEMS.map((i) => [i.id, i]));
const box = (p: (typeof SHOWCASE_PLACEMENTS)[number]) => {
  const f = footprint(byId.get(p.itemId)!, p.rotationDeg);
  return { x0: p.xCm - f.w / 2, x1: p.xCm + f.w / 2, z0: p.zCm - f.d / 2, z1: p.zCm + f.d / 2 };
};

describe("Overview example hall", () => {
  it("uses only approved catalogue items that have a 3D model", () => {
    for (const p of SHOWCASE_PLACEMENTS) {
      const it = byId.get(p.itemId);
      expect(it, p.itemId).toBeDefined();
      expect(it!.status).toBe("approved");
      expect(it!.modelUrl).toMatch(/^\/models\/.+\.glb$/);
      expect(existsSync(path.join(process.cwd(), "public", it!.modelUrl!)), it!.modelUrl!).toBe(true);
    }
  });

  it("fits every item in the hall, so no red warning shows", () => {
    for (const p of SHOWCASE_PLACEMENTS) expect(checkFit(byId.get(p.itemId)!, SHOWCASE_SPACE, p).fits, p.itemId).toBe(true);
  });

  it("keeps stage items on the stage (4.8 m wide, z 629 to 725 cm)", () => {
    for (const p of SHOWCASE_PLACEMENTS.filter((p) => p.area === "stage")) {
      const b = box(p);
      expect(b.x0).toBeGreaterThanOrEqual(-240);
      expect(b.x1).toBeLessThanOrEqual(240);
      expect(b.z0).toBeGreaterThanOrEqual(629);
      expect(b.z1).toBeLessThanOrEqual(725);
    }
  });

  it("has no two items standing in each other", () => {
    const floor = SHOWCASE_PLACEMENTS.map((p) => ({ p, b: box(p) }));
    for (let i = 0; i < floor.length; i++) {
      for (let j = i + 1; j < floor.length; j++) {
        const a = floor[i], c = floor[j];
        if ((a.p.area ?? "floor") !== (c.p.area ?? "floor")) continue;
        const overlap = a.b.x0 < c.b.x1 && c.b.x0 < a.b.x1 && a.b.z0 < c.b.z1 && c.b.z0 < a.b.z1;
        expect(overlap, `${a.p.itemId} and ${c.p.itemId}`).toBe(false);
      }
    }
  });

  it("ships the still at the size the hero expects", async () => {
    const meta = await sharp(path.join(process.cwd(), "public", SHOWCASE_POSTER.src)).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["webp", SHOWCASE_POSTER.width, SHOWCASE_POSTER.height]);
  });
});
