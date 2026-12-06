import { describe, expect, it } from "vitest";
import { viewFileName } from "@/lib/view-files";

describe("captured view file names", () => {
  it("uses the couple's names and the view number", () => {
    expect(viewFileName("Nurul & Hakim", 2, "jpg")).toBe("nurul-hakim-view-2.jpg");
    expect(viewFileName("Aisyah & Daniel", 1, "png")).toBe("aisyah-daniel-view-1.png");
  });
  it("falls back to event when the names have no letters", () => {
    expect(viewFileName("&&", 3, "jpg")).toBe("event-view-3.jpg");
  });
});
