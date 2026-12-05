import { describe, expect, it } from "vitest";
import { kvGet, kvSet, kvSweep, kvTake } from "@/lib/server/kv";
import { readLocalFile, removeFiles, saveFile } from "@/lib/server/files";

// Without DATABASE_URL and BLOB_READ_WRITE_TOKEN (see vitest.config.mts) these use a temporary data folder.
describe("server storage on a laptop", () => {
  it("keeps small values, and gives a single-use value out once only", async () => {
    await kvSet("hi3d:quote:q1", JSON.stringify({ credits: 45, at: Date.now() }));
    expect(JSON.parse((await kvGet("hi3d:quote:q1"))!).credits).toBe(45);
    const [a, b] = await Promise.all([kvTake("hi3d:quote:q1"), kvTake("hi3d:quote:q1")]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    expect(await kvGet("hi3d:quote:q1")).toBeNull();
  });

  it("clears old quotes and keeps new ones", async () => {
    await kvSet("hi3d:quote:old", JSON.stringify({ credits: 45, at: 1 }));
    await kvSet("hi3d:quote:new", JSON.stringify({ credits: 45, at: Date.now() }));
    await kvSweep("hi3d:quote:", Date.now() - 60_000);
    expect(await kvGet("hi3d:quote:old")).toBeNull();
    expect(await kvGet("hi3d:quote:new")).not.toBeNull();
  });

  it("saves, reads and removes files", async () => {
    const data = new Uint8Array([1, 2, 3]);
    expect(await saveFile("share-models/demo/a-0123456789abcdef.glb", data, "model/gltf-binary")).toBeNull();
    expect(await readLocalFile("share-models/demo/a-0123456789abcdef.glb")).toEqual(data);
    await removeFiles("share-models/demo/");
    expect(await readLocalFile("share-models/demo/a-0123456789abcdef.glb")).toBeNull();
  });
});
