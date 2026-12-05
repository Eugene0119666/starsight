import { describe, expect, it } from "vitest";
import { chooseFrames, frameMetrics, frameTimes, type FrameScore } from "@/lib/video-frames";

const W = 64;
const H = 48;
/** RGBA pixels from a function of x and y giving a grey level 0..255. */
const image = (f: (x: number, y: number) => number) => {
  const px = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const v = f(x, y);
      px.set([v, v, v, 255], (y * W + x) * 4);
    }
  return px;
};

describe("picking frames from a video", () => {
  it("looks at four moments in each stretch, never past the end", () => {
    const t = frameTimes(10, 2);
    expect(t).toHaveLength(2);
    expect(t[0]).toEqual([1.2, 2.2, 3.2, 4.2]);
    expect(t[1][3]).toBeCloseTo(9.2, 6);
    expect(Math.max(...frameTimes(1, 1)[0])).toBeLessThan(1);
  });

  it("scores a sharp, well-lit frame above a flat, a blurred or a dark one", () => {
    const sharp = frameMetrics(image((x, y) => ((x >> 2) + (y >> 2)) % 2 ? 200 : 60), W, H).quality;
    const blurred = frameMetrics(image((x) => 60 + (140 * x) / W), W, H).quality;
    const flat = frameMetrics(image(() => 128), W, H).quality;
    const dark = frameMetrics(image((x, y) => ((x >> 2) + (y >> 2)) % 2 ? 12 : 2), W, H).quality;
    expect(sharp).toBeGreaterThan(blurred);
    expect(blurred).toBeGreaterThan(flat);
    expect(flat).toBe(0);
    expect(sharp).toBeGreaterThan(dark * 10);
  });

  it("keeps the sharpest frame of each stretch, and prefers a different view when sharpness is close", () => {
    const sig = (v: number) => new Float32Array(48).fill(v);
    const f = (time: number, quality: number, look: number): FrameScore => ({ time, quality, signature: sig(look) });
    const picked = chooseFrames([
      [f(1, 0.2, 0.5), f(2, 0.9, 0.5)],
      [f(3, 1, 0.5), f(4, 0.95, 0.1)],
    ]);
    expect(picked.map((p) => p.time)).toEqual([2, 4]);
  });
});
