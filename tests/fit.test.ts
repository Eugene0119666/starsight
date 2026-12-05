import { describe, expect, it } from "vitest";
import { checkFit, clampToSpace, fitLabel, footprint } from "@/lib/fit";
import type { Space } from "@/lib/types";

const stage: Space = { kind: "stage", widthCm: 300, depthCm: 250, heightCm: 300 };
const table: Space = { kind: "table", widthCm: 180, depthCm: 180, heightCm: 60 };
const arch = { widthCm: 240, depthCm: 60, heightCm: 240 };
const backdrop = { widthCm: 320, depthCm: 30, heightCm: 250 };

describe("footprint", () => {
  it("swaps width and depth at 90 and 270 degrees", () => {
    expect(footprint(arch, 0)).toEqual({ w: 240, d: 60 });
    expect(footprint(arch, 90)).toEqual({ w: 60, d: 240 });
    expect(footprint(arch, 180)).toEqual({ w: 240, d: 60 });
    expect(footprint(arch, 270)).toEqual({ w: 60, d: 240 });
  });
});

describe("checkFit on a stage wall", () => {
  it("fits a 240 cm arch on a 300 cm stage with 60 cm spare", () => {
    const r = checkFit(arch, stage);
    expect(r).toEqual({ fits: true, problem: null, byCm: 0, spareCm: 60 });
    expect(fitLabel(r)).toBe("Fits · 60 cm spare");
  });

  it("reports a 320 cm backdrop as 20 cm too wide", () => {
    const r = checkFit(backdrop, stage);
    expect(r.problem).toBe("too-wide");
    expect(r.byCm).toBe(20);
    expect(fitLabel(r)).toBe("Too wide by 20 cm");
  });

  it("reports the backdrop turned 90 degrees as too deep", () => {
    const r = checkFit(backdrop, stage, { xCm: 0, zCm: 0, rotationDeg: 90 });
    expect(r.problem).toBe("too-deep");
    expect(r.byCm).toBe(70);
  });

  it("checks height first", () => {
    const r = checkFit({ widthCm: 10, depthCm: 10, heightCm: 310 }, stage);
    expect(r.problem).toBe("too-tall");
    expect(r.byCm).toBe(10);
  });

  it("reports how far an item sticks out when it is moved off the stage", () => {
    const r = checkFit(arch, stage, { xCm: 50, zCm: 0, rotationDeg: 0 });
    // right edge at 50 + 120 = 170, stage edge at 150
    expect(r.problem).toBe("outside");
    expect(r.byCm).toBe(20);
    expect(fitLabel(r)).toBe("20 cm outside the space");
  });

  it("fits exactly at the edge", () => {
    expect(checkFit(arch, stage, { xCm: 30, zCm: 0, rotationDeg: 0 }).fits).toBe(true);
  });
});

describe("checkFit on a round table", () => {
  it("fits a small lantern", () => {
    expect(checkFit({ widthCm: 30, depthCm: 30, heightCm: 45 }, table).fits).toBe(true);
  });

  it("uses the footprint's corners against the circle", () => {
    // 130 x 130: half-diagonal 91.9 cm > 90 cm radius
    const r = checkFit({ widthCm: 130, depthCm: 130, heightCm: 40 }, table);
    expect(r.fits).toBe(false);
    expect(r.problem).toBe("too-wide");
  });

  it("reports a centrepiece pushed past the edge", () => {
    const r = checkFit({ widthCm: 30, depthCm: 30, heightCm: 45 }, table, { xCm: 80, zCm: 0, rotationDeg: 0 });
    expect(r.problem).toBe("outside");
  });

  it("checks the allowed height above the table", () => {
    expect(checkFit({ widthCm: 30, depthCm: 30, heightCm: 70 }, table).problem).toBe("too-tall");
  });
});

describe("clampToSpace", () => {
  it("pulls an item back inside a rectangle", () => {
    expect(clampToSpace(arch, stage, { xCm: 500, zCm: -500, rotationDeg: 0 })).toEqual({ xCm: 30, zCm: -95 });
  });

  it("pulls an item back inside a circle along the same direction", () => {
    const p = clampToSpace({ widthCm: 30, depthCm: 30, heightCm: 10 }, table, { xCm: 200, zCm: 0, rotationDeg: 0 });
    expect(p.zCm).toBe(0);
    expect(p.xCm).toBeCloseTo(90 - Math.hypot(15, 15), 5);
    expect(checkFit({ widthCm: 30, depthCm: 30, heightCm: 10 }, table, { ...p, rotationDeg: 0 }).fits).toBe(true);
  });
});
