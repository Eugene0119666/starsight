import { describe, expect, it } from "vitest";
import { sizeProblem } from "@/components/PhotoVenueStep";

describe("venue size message", () => {
  it("names the size that is out of range", () => {
    expect(sizeProblem({ depthCm: "150", widthCm: "100", heightCm: "50" })).toBe("Length must be 100 m or less (you typed 150 m).");
    expect(sizeProblem({ depthCm: "36", widthCm: "1", heightCm: "7" })).toBe("Width must be at least 2 m.");
  });
  it("asks for missing sizes and accepts good ones", () => {
    expect(sizeProblem({ depthCm: "", widthCm: "", heightCm: "" })).toBe("Enter the length, width and height first.");
    expect(sizeProblem({ depthCm: "36", widthCm: "24", heightCm: "" })).toBe("Enter the height too.");
    expect(sizeProblem({ depthCm: "36", widthCm: "24", heightCm: "7" })).toBeNull();
  });
});
