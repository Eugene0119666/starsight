import { readdirSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { builtInThumbUrl } from "@/lib/assets";

const models = readdirSync(path.join(process.cwd(), "public/models")).filter((f) => f.endsWith(".glb"));

describe("built-in model previews", () => {
  it("maps a built-in model to its preview, and nothing else", () => {
    expect(builtInThumbUrl("/models/pelamin-set.glb")).toBe("/thumbs/pelamin-set.webp");
    expect(builtInThumbUrl("asset:a-0123456789abcdef")).toBeNull();
    expect(builtInThumbUrl("/models/../secret.glb")).toBeNull();
    expect(builtInThumbUrl(null)).toBeNull();
  });

  it("has a 512 × 512 WebP preview for every model in public/models (run scripts/render-thumbs.mjs)", async () => {
    expect(models.length).toBeGreaterThan(0);
    for (const m of models) {
      const file = path.join(process.cwd(), "public", builtInThumbUrl(`/models/${m}`)!);
      const meta = await sharp(file).metadata();
      expect([m, meta.format, meta.width, meta.height]).toEqual([m, "webp", 512, 512]);
    }
  });
});
