import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, flatten, instance, join, meshopt, palette, prune, simplify, sparse, textureCompress, unpartition, weld } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";

/**
 * Makes a Hi3D model small enough for phones, inside the server (no command-line tool, so it runs on Vercel too).
 * The same steps and settings as `gltf-transform optimize` in scripts/shrink-model.mjs: keep ~5% of the vertices
 * where the error stays under 0.1% of the model's size, 1024 px WebP textures, Meshopt compression. A 40 MB Hi3D
 * model comes out at about 0.5 MB.
 *
 * One change of order: textures are resized first. Hi3D's two 8192 px textures are cheap to shrink (sharp decodes
 * JPEG at reduced size) but costly to inspect at full size, which prune does. This keeps the peak at about 650 MB
 * instead of 1.4 GB, under the 1 GB a function gets on Vercel's Hobby plan.
 */
export async function shrinkGlb(input: Uint8Array): Promise<Uint8Array> {
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });
  const doc = await io.readBinary(input);
  await doc.transform(
    dedup(),
    textureCompress({ encoder: sharp, targetFormat: "webp", resize: [1024, 1024] }),
    instance(),
    palette(),
    flatten(),
    join({ keepNamed: false, keepMeshes: false }),
    weld(),
    simplify({ simplifier: MeshoptSimplifier, ratio: 0.05, error: 0.001, lockBorder: false }),
    prune({ keepAttributes: false, keepIndices: false, keepLeaves: false, keepSolidTextures: false }),
    sparse(),
    meshopt({ encoder: MeshoptEncoder, level: "high" }),
    unpartition(),
  );
  return io.writeBinary(doc);
}
