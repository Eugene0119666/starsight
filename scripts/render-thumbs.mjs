// Renders a preview picture of every built-in model: public/models/<name>.glb -> public/thumbs/<name>.webp.
//
//   node scripts/render-thumbs.mjs
//
// Needs Playwright with Chromium (npm i -D playwright && npx playwright install chromium). Serves the repo on a local
// port, draws each model in a headless browser with three.js (same light as lib/model-thumb), framed tightly on its
// bounding box from the front and a little above, and saves a 512 × 512 WebP.
import { chromium } from "playwright";
import sharp from "sharp";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const models = fs.readdirSync(path.join(root, "public/models")).filter((f) => f.endsWith(".glb")).sort();
const outDir = path.join(root, "public/thumbs");
fs.mkdirSync(outDir, { recursive: true });

const PAGE = `<!doctype html><script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js"}}</script>
<script type="module">
import * as THREE from "three";
import { GLTFLoader } from "/node_modules/three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "/node_modules/three/examples/jsm/libs/meshopt_decoder.module.js";
import { RoomEnvironment } from "/node_modules/three/examples/jsm/environments/RoomEnvironment.js";
window.render = async (url, px) => {
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url);
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(px, px, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#f3efe7");
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8070, 1.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(2, 4, 3);
  scene.add(sun);
  const model = gltf.scene;
  model.traverse((o) => { if (o.isMesh && !o.geometry.getAttribute("normal")) o.geometry.computeVertexNormals(); });
  const box = new THREE.Box3().setFromObject(model);
  const centre = box.getCenter(new THREE.Vector3());
  model.position.sub(centre);
  box.translate(centre.clone().negate());
  scene.add(model);
  // fit the 8 corners of the box, not a sphere around it: big flat sets fill the picture too
  const fov = 30, tan = Math.tan(THREE.MathUtils.degToRad(fov / 2)) * 0.9;
  const dir = new THREE.Vector3(0.45, 0.42, 1).normalize();
  const up = new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(up, dir).normalize();
  const camUp = new THREE.Vector3().crossVectors(dir, right).normalize();
  let dist = 0;
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
    const p = new THREE.Vector3(x, y, z);
    const toward = p.dot(dir);
    dist = Math.max(dist, toward + Math.abs(p.dot(right)) / tan, toward + Math.abs(p.dot(camUp)) / tan);
  }
  const camera = new THREE.PerspectiveCamera(fov, 1, dist / 100, dist * 10);
  camera.position.copy(dir.multiplyScalar(dist));
  camera.lookAt(0, 0, 0);
  renderer.render(scene, camera);
  const data = renderer.domElement.toDataURL("image/png");
  renderer.dispose();
  return data;
};
window.ready = true;
</script>`;

const types = { ".js": "text/javascript", ".glb": "model/gltf-binary", ".html": "text/html" };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url ?? "/").split("?")[0]);
  if (url === "/") return res.writeHead(200, { "content-type": "text/html" }).end(PAGE);
  const file = path.join(root, url.startsWith("/models/") ? "public" : "", url);
  if (!file.startsWith(root) || !fs.existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" }).end(fs.readFileSync(file));
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage();
await page.goto(base + "/");
await page.waitForFunction(() => window.ready === true);
for (const name of models) {
  const png = await page.evaluate(([u, px]) => window.render(u, px), [`/models/${name}`, 512]);
  const out = path.join(outDir, name.replace(/\.glb$/, ".webp"));
  await sharp(Buffer.from(png.split(",")[1], "base64")).webp({ quality: 82 }).toFile(out);
  console.log("Wrote", path.relative(root, out), fs.statSync(out).size, "bytes");
}
await browser.close();
server.close();
