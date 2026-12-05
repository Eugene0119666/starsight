#!/usr/bin/env node
/**
 * Shrinks a GLB from Hi3D so it loads fast on a phone, and saves it in public/models.
 *
 *   npm run shrink-model -- <hi3d-output.glb> <name>
 *   e.g. npm run shrink-model -- ~/Downloads/arch.glb floral-arch   →  public/models/floral-arch.glb
 *
 * Hi3D's v3.0 High Quality output is about 40 MB: ~1.7 million triangles and two 8192 px textures
 * (about 360 MB of GPU memory each). This keeps ~5% of the vertices (where the error stays under 0.1%
 * of the model's size), resizes the textures to 1024 px WebP and compresses the mesh with Meshopt,
 * which three.js decodes locally. The pelamin went from 40.6 MB to 0.47 MB and looks the same.
 * Uses glTF Transform through npx, so nothing is added to the app's dependencies.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const GLTF_TRANSFORM = "@gltf-transform/cli@4.5.1";
const NAME_RE = /^[\w.-]+$/; // same rule as MODEL_RE in lib/items.ts

const [input, rawName] = process.argv.slice(2);
if (!input || !rawName) {
  console.error("Usage: npm run shrink-model -- <hi3d-output.glb> <name>");
  process.exit(1);
}
const name = rawName.replace(/\.glb$/i, "");
if (!NAME_RE.test(name)) {
  console.error(`"${rawName}" can only use letters, numbers, dots, dashes and underscores.`);
  process.exit(1);
}
const src = resolve(input);
if (!existsSync(src)) {
  console.error(`Cannot find ${src}`);
  process.exit(1);
}
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "public", "models", `${name}.glb`);
mkdirSync(dirname(out), { recursive: true });

const args = [
  "--yes",
  GLTF_TRANSFORM,
  "optimize",
  src,
  out,
  "--compress", "meshopt",
  "--texture-compress", "webp",
  "--texture-size", "1024",
  "--simplify-ratio", "0.05",
  "--simplify-error", "0.001",
];
const r = spawnSync("npx", args, { stdio: "inherit", shell: process.platform === "win32" });
if (r.status !== 0) process.exit(r.status ?? 1);

const mb = (f) => (statSync(f).size / 1e6).toFixed(2);
console.log(`\n${mb(src)} MB → ${mb(out)} MB`);
console.log(`Saved public/models/${name}.glb. Set the item's 3D model to /models/${name}.glb and open its page to run the size test.`);
console.log(`Add the Hi3D proof to docs/hi3d-proof/${name}/ (input image, settings, task ID, credits).`);
