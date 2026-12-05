import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  assetIdFromHash,
  assetIdOf,
  assetRef,
  cleanName,
  isGlb,
  isModelRef,
  itemsUsingModel,
  modelAssetIds,
  modelRefOf,
  nameFromFile,
  sharedModelPath,
  uploadKind,
} from "@/lib/assets";
import { sha256HexSync } from "@/lib/sha256";
import { deleteShare, getModel, getShare, mayAddModel, missingModels, putModel, putShare } from "@/lib/share-server";
import { seedDB } from "@/lib/seed";

const MB = 1024 * 1024;
/** A tiny stand-in GLB: the "glTF" header and some bytes. Enough for the checks here, which never parse it. */
const glb = (fill: number) => {
  const b = new Uint8Array(64).fill(fill);
  b.set([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 64, 0, 0, 0]);
  return b;
};
const idOf = (b: Uint8Array) => assetIdFromHash(createHash("sha256").update(b).digest("hex"));

describe("asset references", () => {
  it("reads an uploaded asset id from an item's model and nothing else", () => {
    expect(assetIdOf("asset:a-0123456789abcdef")).toBe("a-0123456789abcdef");
    expect(assetIdOf("/models/pelamin-set.glb")).toBeNull();
    expect(assetIdOf("asset:a-XYZ")).toBeNull();
    expect(assetIdOf("asset:../../etc/passwd")).toBeNull();
    expect(assetIdOf(null)).toBeNull();
  });

  it("accepts built-in files and uploaded assets as models", () => {
    expect(isModelRef("/models/pelamin-set.glb")).toBe(true);
    expect(isModelRef(assetRef("a-0123456789abcdef"))).toBe(true);
    expect(isModelRef("https://example.com/x.glb")).toBe(false);
    expect(modelRefOf({ id: "/models/pelamin-set.glb", builtIn: true })).toBe("/models/pelamin-set.glb");
    expect(modelRefOf({ id: "a-0123456789abcdef", builtIn: false })).toBe("asset:a-0123456789abcdef");
  });

  it("names an asset from its file name and keeps names short", () => {
    expect(nameFromFile("floral-arch_v2.glb")).toBe("Floral arch v2");
    expect(nameFromFile(".glb")).toBe("Untitled");
    expect(cleanName("  Pelamin   gold ")).toBe("Pelamin gold");
    expect(cleanName("   ")).toBeNull();
    expect(cleanName("x".repeat(61))).toBeNull();
  });

  it("finds the items that use a model, and the uploaded models a proposal needs", () => {
    const items = seedDB().items.map((i) => (i.id === "it-arch" ? { ...i, modelUrl: "asset:a-0123456789abcdef" } : i));
    expect(itemsUsingModel({ id: "a-0123456789abcdef", builtIn: false }, items).map((i) => i.id)).toEqual(["it-arch"]);
    expect(itemsUsingModel({ id: "/models/pelamin-set.glb", builtIn: true }, items).map((i) => i.id)).toEqual(["it-pelamin"]);
    expect(modelAssetIds([...items, ...items])).toEqual(["a-0123456789abcdef"]);
    expect(sharedModelPath("aisyah-daniel", "asset:a-0123456789abcdef")).toBe("/api/share/aisyah-daniel/models/a-0123456789abcdef");
    expect(sharedModelPath("aisyah-daniel", "/models/pelamin-set.glb")).toBe("/models/pelamin-set.glb");
  });
});

describe("uploads", () => {
  it("sorts files into photos and models, with size limits", () => {
    expect(uploadKind({ name: "a.jpg", type: "image/jpeg", size: MB })).toEqual({ kind: "photo" });
    expect(uploadKind({ name: "a.webp", type: "image/webp", size: 9 * MB })).toHaveProperty("error");
    expect(uploadKind({ name: "arch.GLB", type: "", size: 3 * MB })).toEqual({ kind: "model" });
    expect(uploadKind({ name: "raw.glb", type: "model/gltf-binary", size: 51 * MB })).toHaveProperty("error");
    expect(uploadKind({ name: "notes.pdf", type: "application/pdf", size: 1000 })).toHaveProperty("error");
    expect(uploadKind({ name: "scene.gltf", type: "model/gltf+json", size: 1000 })).toHaveProperty("error");
  });

  it("knows a GLB by its header", () => {
    expect(isGlb(glb(1))).toBe(true);
    expect(isGlb(new TextEncoder().encode("PK\u0003\u0004 not a model"))).toBe(false);
    expect(isGlb(new Uint8Array(3))).toBe(false);
  });

  it("gives the same file the same id, in browsers without crypto.subtle too", () => {
    for (const bytes of [new Uint8Array(0), new TextEncoder().encode("abc"), glb(7), new Uint8Array(200).map((_, i) => i)]) {
      expect(sha256HexSync(bytes)).toBe(createHash("sha256").update(bytes).digest("hex"));
    }
    expect(assetIdFromHash("ABCDEF0123456789FFFF")).toBe("a-abcdef0123456789");
  });
});

describe("models shared with the client link", () => {
  const TOKEN = "planner-browser-token-0001";
  const db = seedDB();
  const model = glb(3);
  const id = idOf(model);
  const items = db.items.map((i) => (i.id === "it-stand" ? { ...i, modelUrl: assetRef(id) } : i));
  const ev = db.events.find((e) => e.id === "aisyah-daniel")!;

  it("asks for the uploaded models the proposal uses, then serves them", async () => {
    await deleteShare("aisyah-daniel");
    await putShare("aisyah-daniel", ev, items, TOKEN);
    expect(await missingModels("aisyah-daniel")).toEqual([id]);
    expect(await putModel("aisyah-daniel", id, model)).toBe("ok");
    expect(await missingModels("aisyah-daniel")).toEqual([]);
    expect(await getModel("aisyah-daniel", id)).toEqual({ data: model });
  });

  it("only takes the exact file the items point at", async () => {
    const other = glb(4);
    expect(await putModel("aisyah-daniel", idOf(other), other)).toBe("not_used");
    expect(await putModel("aisyah-daniel", id, glb(5))).toBe("wrong_hash");
    expect(await putModel("aisyah-daniel", id, new Uint8Array(64))).toBe("not_glb");
    expect(await putModel("no-such-page", id, model)).toBe("not_found");
    expect(await mayAddModel("aisyah-daniel", id, "someone-else-token-000002")).toBe("not_owner");
    expect(await mayAddModel("aisyah-daniel", idOf(other), TOKEN)).toBe("not_used");
    expect(await mayAddModel("aisyah-daniel", id, TOKEN)).toBe("ok");
  });

  it("asks for the venue model too, and keeps only a built-in or uploaded one", async () => {
    const hall = glb(9);
    const hallId = idOf(hall);
    await putShare("aisyah-daniel", { ...ev, space: { ...ev.space, venueModel: assetRef(hallId) } }, db.items, TOKEN);
    expect(await missingModels("aisyah-daniel")).toEqual([hallId]);
    expect(await putModel("aisyah-daniel", hallId, hall)).toBe("ok");
    expect(await getModel("aisyah-daniel", hallId)).toEqual({ data: hall });
    await putShare("aisyah-daniel", { ...ev, space: { ...ev.space, venueModel: "https://example.com/x.glb" } }, db.items, TOKEN);
    expect((await getShare("aisyah-daniel"))?.event.space.venueModel).toBeNull();
    expect(await getModel("aisyah-daniel", hallId)).toBeNull();
    await deleteShare("aisyah-daniel");
  });

  it("drops a model when the proposal stops using it or is removed", async () => {
    await putShare("aisyah-daniel", ev, db.items, TOKEN);
    expect(await getModel("aisyah-daniel", id)).toBeNull();
    await putShare("aisyah-daniel", ev, items, TOKEN);
    await putModel("aisyah-daniel", id, model);
    await deleteShare("aisyah-daniel");
    expect(await getModel("aisyah-daniel", id)).toBeNull();
  });
});
