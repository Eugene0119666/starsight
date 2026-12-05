import { describe, expect, it } from "vitest";
import { MODEL_TOLERANCE, modelSize, modelSizeLabel, pct } from "@/lib/model-size";

// The pelamin GLB from Hi3D, in its own units (unit box): 1.0 wide, 0.7465 high, 0.7166 deep.
const PELAMIN_BOX = { x: 1.0, y: 0.7465, z: 0.7166 };

describe("modelSize", () => {
  it("scales by the measured height and keeps the model's proportions", () => {
    const m = modelSize(PELAMIN_BOX, { widthCm: 360, depthCm: 260, heightCm: 270 })!;
    expect(m.scale).toBeCloseTo(2.7 / 0.7465, 6);
    expect(m.hCm).toBe(270);
    expect(m.wCm).toBeCloseTo(361.7, 1);
    expect(m.dCm).toBeCloseTo(259.2, 1);
    expect(m.withinTolerance).toBe(true);
  });

  it("flags a model whose width or depth is more than 10% off the typed size", () => {
    // The same model against the old typed depth of 150 cm: the platform makes it far deeper.
    const m = modelSize(PELAMIN_BOX, { widthCm: 360, depthCm: 150, heightCm: 260 })!;
    expect(m.dCm).toBeCloseTo(249.6, 1);
    expect(m.depthOff).toBeGreaterThan(MODEL_TOLERANCE);
    expect(m.withinTolerance).toBe(false);
  });

  it("passes exactly at the 10% line", () => {
    expect(modelSize({ x: 1.1, y: 1, z: 0.9 }, { widthCm: 100, depthCm: 100, heightCm: 100 })!.withinTolerance).toBe(true);
    expect(modelSize({ x: 1.11, y: 1, z: 1 }, { widthCm: 100, depthCm: 100, heightCm: 100 })!.withinTolerance).toBe(false);
  });

  it("returns null for an empty box or no height", () => {
    expect(modelSize({ x: 1, y: 0, z: 1 }, { widthCm: 100, depthCm: 100, heightCm: 100 })).toBeNull();
    expect(modelSize({ x: 1, y: 1, z: 1 }, { widthCm: 100, depthCm: 100, heightCm: 0 })).toBeNull();
  });
});

describe("labels", () => {
  it("writes signed percentages", () => {
    expect(pct(0.004)).toBe("±0%");
    expect(pct(0.052)).toBe("+5%");
    expect(pct(-0.4)).toBe("−40%");
  });

  it("says whether the model passes", () => {
    const m = modelSize(PELAMIN_BOX, { widthCm: 360, depthCm: 260, heightCm: 270 })!;
    expect(modelSizeLabel(m)).toBe("Scaled to 270 cm high, the model is 362 × 259 cm (width ±0%, depth ±0%). Within 10%.");
  });
});
