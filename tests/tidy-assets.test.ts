import { describe, expect, it } from "vitest";
import { modelRefOf, tidyAssets, type Asset } from "@/lib/assets";

const model = (id: string, name: string): Asset => ({ id, kind: "model", name, mime: "model/gltf-binary", bytes: 10, createdAt: 1, thumb: null, builtIn: false });

describe("tidyAssets", () => {
  const unused = model("a-0000000000000001", "Venue (Claude vision) v2: Community hall (built from one photo)");
  const used = model("a-0000000000000002", "Venue (Claude vision): Flower garden lawn");
  const hi3d = model("a-0000000000000003", "Community hall (built from one photo) (Hi3D)");
  const mine = model("a-0000000000000004", "Pelamin set");

  it("leaves out unused venue copies from early test builds and drops provider names from the rest", () => {
    const out = tidyAssets([unused, used, hi3d, mine], new Set([modelRefOf(used)]));
    expect(out.map((a) => a.name)).toEqual(["Flower garden lawn", "Community hall (built from one photo)", "Pelamin set"]);
  });
});
