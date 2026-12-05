"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Layout, VenueType } from "@/lib/types";

export interface VenueSceneHandle {
  capture: () => string | null;
}

export interface VenueSceneProps {
  venueType: VenueType;
  guests: number;
  palette: [string, string, string, string];
  layout: Layout;
  autoRotate?: boolean;
  className?: string;
}

/**
 * Procedural wedding venue preview: floor, tables & chairs sized from the guest
 * count, focal point (pelamin / floral arch / stage), aisle, florals and lighting,
 * all coloured from the palette. A rough layout for client discussion, not a
 * floor plan to scale.
 */
const VenueScene = forwardRef<VenueSceneHandle, VenueSceneProps>(function VenueScene(
  { venueType, guests, palette, layout, autoRotate = true, className = "" },
  ref,
) {
  const mountRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const renderOnce = useRef<() => void>(() => {});
  const key = JSON.stringify({ venueType, guests, layout });
  const paletteRef = useRef(palette);
  paletteRef.current = palette;
  const slotsRef = useRef<THREE.MeshStandardMaterial[][] | null>(null);
  const camState = useRef<{ pos: THREE.Vector3; target: THREE.Vector3; venue: VenueType } | null>(null);

  useImperativeHandle(ref, () => ({
    capture: () => {
      const r = rendererRef.current;
      if (!r) return null;
      renderOnce.current();
      return r.domElement.toDataURL("image/jpeg", 0.82);
    },
  }));

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    } catch {
      mount.innerHTML = '<div style="padding:24px;font-size:14px;color:#948e82">3D preview needs WebGL, which this browser has turned off.</div>';
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    rendererRef.current = renderer;
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const { bounds, slots, walls } = buildVenue(scene, { venueType, guests: clamp(guests, 10, 1000), palette: paletteRef.current, layout });
    slotsRef.current = slots;

    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 400);
    const span = Math.max(bounds.w, bounds.d);
    camera.position.set(bounds.w * 0.7, span * 0.62 + 5, bounds.d * 0.78);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.target.set(0, 1, -bounds.d * 0.08);
    controls.maxPolarAngle = Math.PI * 0.47;
    controls.minDistance = 4;
    controls.maxDistance = span * 2.2;
    controls.autoRotate = autoRotate;
    controls.autoRotateSpeed = 0.6;
    // keep the planner's view when only the layout changes
    const saved = camState.current;
    if (saved && saved.venue === venueType) {
      camera.position.copy(saved.pos);
      controls.target.copy(saved.target);
    }

    const resize = () => {
      const w = mount.clientWidth;
      const h = mount.clientHeight;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = "100%";
      renderer.domElement.style.height = "100%";
      camera.aspect = w / Math.max(h, 1);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(mount);
    resize();

    renderOnce.current = () => renderer.render(scene, camera);
    let raf = 0;
    const tmp = new THREE.Vector3();
    const loop = () => {
      controls.update();
      for (const wl of walls) wl.mesh.visible = tmp.subVectors(camera.position, wl.mesh.position).dot(wl.normal) < 0;
      renderer.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    loop();

    return () => {
      camState.current = { pos: camera.position.clone(), target: controls.target.clone(), venue: venueType };
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose?.();
      });
      renderer.dispose();
      rendererRef.current = null;
      mount.innerHTML = "";
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, autoRotate]);

  /* live colour changes: ease each palette material to its new colour */
  const paletteKey = palette.join(",");
  useEffect(() => {
    const slots = slotsRef.current;
    if (!slots) return;
    const targets = palette.map((c) => new THREE.Color(c));
    const starts = slots.map((list) => list.map((m) => m.color.clone()));
    const t0 = performance.now();
    let raf = 0;
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / 350);
      const e = 1 - Math.pow(1 - k, 3);
      slots.forEach((list, i) => list.forEach((m, j) => m.color.copy(starts[i][j]).lerp(targets[i], e)));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    step();
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paletteKey]);

  return <div ref={mountRef} className={`relative h-full w-full cursor-grab active:cursor-grabbing ${className}`} />;
});

export default VenueScene;

/* ───────────────────────── scene builder ───────────────────────── */

const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, Number.isFinite(n) ? n : a));

const FLOOR: Record<VenueType, { color: string; rough: number; metal: number; sky: string }> = {
  Ballroom: { color: "#2b2520", rough: 0.35, metal: 0.15, sky: "#15120f" },
  Dewan: { color: "#8d8474", rough: 0.8, metal: 0, sky: "#1a1815" },
  Garden: { color: "#4d6638", rough: 1, metal: 0, sky: "#1d2420" },
  Beach: { color: "#d8c6a0", rough: 1, metal: 0, sky: "#1b2228" },
};

function std(color: string, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.7, ...extra });
}

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], shadow = true) {
  const m = new THREE.InstancedMesh(geo, mat, Math.max(mats.length, 1));
  mats.forEach((x, i) => m.setMatrixAt(i, x));
  m.count = mats.length;
  m.castShadow = shadow;
  m.receiveShadow = true;
  return m;
}

const at = (x: number, y: number, z: number, ry = 0, s = 1) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), new THREE.Vector3(s, s, s));

function buildVenue(
  scene: THREE.Scene,
  o: { venueType: VenueType; guests: number; palette: [string, string, string, string]; layout: Layout },
) {
  const L = o.layout;
  /* materials that take a palette colour, so colours can change live without a rebuild */
  const slots: THREE.MeshStandardMaterial[][] = [[], [], [], []];
  /* walls hide when the camera is outside them (cutaway view) */
  const walls: { mesh: THREE.Mesh; normal: THREE.Vector3 }[] = [];
  const pm = (slot: 0 | 1 | 2 | 3, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) => {
    const m = std(o.palette[slot], extra);
    slots[slot].push(m);
    return m;
  };
  const f = FLOOR[o.venueType];
  scene.background = new THREE.Color(f.sky);
  scene.fog = new THREE.Fog(f.sky, 40, 140);

  /* tables → positions */
  const aisleHalf = L.aisle ? 1.8 : 0.9;
  const tables: { x: number; z: number }[] = [];
  let seatsPer = 10;
  if (L.tableShape === "round") {
    const n = Math.ceil(o.guests / 10);
    const perSide = Math.ceil(n / 2);
    const cols = Math.max(2, Math.round(Math.sqrt(perSide * 0.7)));
    for (let i = 0; i < n; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const k = Math.floor(i / 2);
      const col = k % cols;
      const row = Math.floor(k / cols);
      tables.push({ x: side * (aisleHalf + 1.9 + col * 3.4), z: row * 3.4 });
    }
  } else {
    seatsPer = 12; // 6m long table, 6 a side
    const n = Math.ceil(o.guests / seatsPer);
    const perSide = Math.ceil(n / 2);
    const cols = Math.max(1, Math.round(Math.sqrt(perSide * 0.5)));
    for (let i = 0; i < n; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const k = Math.floor(i / 2);
      const col = k % cols;
      const row = Math.floor(k / cols);
      tables.push({ x: side * (aisleHalf + 1.4 + col * 3.0), z: row * 7.2 });
    }
  }
  const maxX = Math.max(...tables.map((t) => Math.abs(t.x)), 6) + 3;
  const maxZ = Math.max(...tables.map((t) => t.z), 0);
  const stageDepth = 6;
  const w = Math.max(maxX * 2, 16);
  const tablesStart = -maxZ / 2 + 1; // centre the block
  const d = maxZ + stageDepth + 10;
  const stageZ = tablesStart - stageDepth - 1;
  const entranceZ = tablesStart + maxZ + 5;
  tables.forEach((t) => (t.z += tablesStart));

  /* floor & surroundings */
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(w + 30, d + 30), std(f.color, { roughness: f.rough, metalness: f.metal }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.z = (stageZ + entranceZ) / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  if (o.venueType === "Ballroom" || o.venueType === "Dewan") {
    const wallMat = std(o.venueType === "Ballroom" ? "#3a3129" : "#cbc1ae", { roughness: 0.9 });
    const back = new THREE.Mesh(new THREE.BoxGeometry(w + 2, 7, 0.3), wallMat);
    back.position.set(0, 3.5, stageZ - 3.5);
    back.receiveShadow = true;
    scene.add(back);
    walls.push({ mesh: back, normal: new THREE.Vector3(0, 0, -1) });
    for (const s of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.3, 7, entranceZ - stageZ + 4), wallMat);
      side.position.set(s * (w / 2 + 1), 3.5, (stageZ + entranceZ) / 2 - 1.5);
      side.receiveShadow = true;
      scene.add(side);
      walls.push({ mesh: side, normal: new THREE.Vector3(s, 0, 0) });
    }
  } else if (o.venueType === "Garden") {
    const trunk = std("#4a3626");
    const leaf = std("#2f4a2c", { roughness: 1 });
    const trees: THREE.Matrix4[] = [];
    for (let i = 0; i < 18; i++) {
      const s = i % 2 ? -1 : 1;
      trees.push(at(s * (w / 2 + 3 + (i % 3) * 2.2), 0, stageZ - 4 + (i / 18) * (entranceZ - stageZ + 6)));
    }
    scene.add(instanced(new THREE.CylinderGeometry(0.15, 0.22, 2.4).translate(0, 1.2, 0), trunk, trees));
    scene.add(instanced(new THREE.ConeGeometry(1.4, 3.8, 10).translate(0, 4, 0), leaf, trees));
  } else {
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(400, 120), std("#2c5361", { roughness: 0.25, metalness: 0.2 }));
    sea.rotation.x = -Math.PI / 2;
    sea.position.set(0, 0.02, stageZ - 70);
    scene.add(sea);
  }

  /* tables, chairs, centrepieces */
  const cloth = pm(1, { roughness: 0.85 });
  const chairMat = L.tableShape === "round" ? pm(1, { roughness: 0.6 }) : std("#8a6a4a", { roughness: 0.6 });
  const chairGeo = new THREE.BoxGeometry(0.42, 0.45, 0.42).translate(0, 0.45 / 2, 0);
  const backGeo = new THREE.BoxGeometry(0.42, 0.5, 0.06).translate(0, 0.7, -0.18);
  const chairs: THREE.Matrix4[] = [];
  const centre: THREE.Matrix4[] = [];
  const candles: THREE.Matrix4[] = [];
  const floralScale = L.florals === "lush" ? 1.35 : 0.85;

  if (L.tableShape === "round") {
    const top = new THREE.CylinderGeometry(0.9, 0.95, 0.76, 28).translate(0, 0.38, 0);
    scene.add(instanced(top, cloth, tables.map((t) => at(t.x, 0, t.z))));
    for (const t of tables) {
      for (let s = 0; s < seatsPer; s++) {
        const a = (s / seatsPer) * Math.PI * 2;
        chairs.push(at(t.x + Math.cos(a) * 1.3, 0, t.z + Math.sin(a) * 1.3, -a - Math.PI / 2));
      }
      centre.push(at(t.x, 0.76, t.z, 0, floralScale));
      candles.push(at(t.x + 0.35, 0.76, t.z), at(t.x - 0.35, 0.76, t.z));
    }
  } else {
    const top = new THREE.BoxGeometry(1.1, 0.76, 6).translate(0, 0.38, 0);
    scene.add(instanced(top, cloth, tables.map((t) => at(t.x, 0, t.z))));
    for (const t of tables) {
      for (let s = 0; s < 6; s++) {
        const z = t.z - 2.5 + s;
        chairs.push(at(t.x - 0.85, 0, z, Math.PI / 2), at(t.x + 0.85, 0, z, -Math.PI / 2));
      }
      for (let c = -1; c <= 1; c++) {
        centre.push(at(t.x, 0.76, t.z + c * 1.9, 0, floralScale * 0.8));
        candles.push(at(t.x, 0.76, t.z + c * 1.9 + 0.5));
      }
    }
  }
  scene.add(instanced(chairGeo, chairMat, chairs));
  scene.add(instanced(backGeo, chairMat, chairs));

  const floralMat = pm(2, { roughness: 0.9 });
  const leafMat = std("#4e6b45", { roughness: 1 });
  const bloom = new THREE.SphereGeometry(0.22, 14, 10).translate(0, 0.2, 0);
  scene.add(instanced(bloom, floralMat, centre));
  scene.add(instanced(new THREE.SphereGeometry(0.28, 10, 6).scale(1.3, 0.35, 1.3).translate(0, 0.05, 0), leafMat, centre));

  /* aisle */
  if (L.aisle) {
    const len = entranceZ - stageZ - stageDepth / 2;
    const runner = new THREE.Mesh(new THREE.PlaneGeometry(1.5, len), pm(1, { roughness: 0.9 }));
    runner.rotation.x = -Math.PI / 2;
    runner.position.set(0, 0.01, stageZ + stageDepth / 2 + len / 2);
    runner.receiveShadow = true;
    scene.add(runner);
    const stands: THREE.Matrix4[] = [];
    const blooms: THREE.Matrix4[] = [];
    const step = L.florals === "lush" ? 2 : 3.2;
    for (let z = stageZ + stageDepth / 2 + 1.5; z < entranceZ - 1; z += step) {
      for (const s of [-1, 1]) {
        stands.push(at(s * 1.2, 0, z));
        blooms.push(at(s * 1.2, 1.1, z, 0, L.florals === "lush" ? 1.6 : 1.1));
      }
    }
    scene.add(instanced(new THREE.CylinderGeometry(0.04, 0.06, 1.1).translate(0, 0.55, 0), pm(3, { metalness: 0.6, roughness: 0.35 }), stands));
    scene.add(instanced(bloom, floralMat, blooms));
  }

  /* focal point */
  const accent = pm(3, { metalness: 0.55, roughness: 0.35 });
  const baseMat = pm(0, { roughness: 0.75 });
  const focal = new THREE.Group();
  focal.position.set(0, 0, stageZ);
  scene.add(focal);
  const add = (m: THREE.Mesh) => {
    m.castShadow = true;
    m.receiveShadow = true;
    focal.add(m);
    return m;
  };

  if (L.focal === "pelamin") {
    add(new THREE.Mesh(new THREE.BoxGeometry(7, 0.9, stageDepth - 1).translate(0, 0.45, 0), baseMat));
    add(new THREE.Mesh(new THREE.BoxGeometry(3, 0.3, 1).translate(0, 0.15, stageDepth / 2), baseMat)); // step
    add(new THREE.Mesh(new THREE.BoxGeometry(7.6, 4.6, 0.25).translate(0, 3.2, -stageDepth / 2 + 0.6), baseMat));
    const arch = add(new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.16, 12, 48, Math.PI), accent));
    arch.position.set(0, 2.2, -stageDepth / 2 + 0.8);
    add(new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.18, 0.3).translate(0, 5.5, -stageDepth / 2 + 0.7), accent));
    for (const s of [-1, 1]) {
      add(new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.55, 0.8).translate(s * 0.65, 0.9 + 0.28, -0.4), pm(1)));
      add(new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.5, 0.14).translate(s * 0.65, 0.9 + 1.2, -0.78), accent));
      add(new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 4.2).translate(s * 3.4, 0.9 + 2.1, -stageDepth / 2 + 1), accent));
    }
  } else if (L.focal === "arch") {
    add(new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.4, 0.25, 40).translate(0, 0.12, 0), pm(1, { roughness: 0.9 })));
    const arch = add(new THREE.Mesh(new THREE.TorusGeometry(2.1, 0.09, 10, 48, Math.PI), accent));
    arch.position.set(0, 0.25, -0.5);
    const archBlooms: THREE.Matrix4[] = [];
    const count = L.florals === "lush" ? 38 : 16;
    for (let i = 0; i < count; i++) {
      const a = (i / (count - 1)) * Math.PI;
      if (L.florals === "light" && a > 0.9 && a < Math.PI - 0.9) continue;
      archBlooms.push(at(Math.cos(a) * 2.1, 0.25 + Math.sin(a) * 2.1 - 0.2, stageZ - 0.5, 0, 1 + ((i * 7) % 5) * 0.12));
    }
    scene.add(instanced(bloom, floralMat, archBlooms));
    scene.add(instanced(new THREE.SphereGeometry(0.2, 8, 6), leafMat, archBlooms.map((m, i) => m.clone().multiply(at(0.15 * (i % 2 ? 1 : -1), 0, 0.1, 0, 1.1)))));
  } else {
    add(new THREE.Mesh(new THREE.BoxGeometry(10, 0.7, stageDepth - 1).translate(0, 0.35, 0), baseMat));
    add(new THREE.Mesh(new THREE.BoxGeometry(10.5, 4.2, 0.2).translate(0, 2.8, -stageDepth / 2 + 0.6), baseMat));
    add(new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.15, 0.25).translate(0, 4.9, -stageDepth / 2 + 0.7), accent));
    add(new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.6, 0.1).translate(0, 2.6, -stageDepth / 2 + 0.75), accent));
    add(new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.8, 0.8).translate(0, 0.7 + 0.4, -0.5), pm(1)));
  }
  // florals flanking the focal point
  const flank: THREE.Matrix4[] = [];
  const fx = L.focal === "stage" ? 5.6 : 4;
  for (const s of [-1, 1]) for (let i = 0; i < (L.florals === "lush" ? 5 : 2); i++) flank.push(at(s * (fx + (i % 2) * 0.4), 0.2 + i * 0.35, stageZ + stageDepth / 2 - 0.8 - i * 0.2, 0, 1.6));
  scene.add(instanced(bloom, floralMat, flank));

  /* lighting */
  scene.add(new THREE.HemisphereLight("#fff1dd", "#2a221b", 0.75));
  const sun = new THREE.DirectionalLight("#ffe8c9", 1.6);
  sun.position.set(w * 0.4, 18, d * 0.35);
  sun.target.position.set(0, 0, (stageZ + entranceZ) / 2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -w;
  sc.right = w;
  sc.top = d;
  sc.bottom = -d;
  sc.far = 80;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);

  const spot = new THREE.SpotLight("#ffd7a0", 60, 30, Math.PI / 6, 0.5, 1.6);
  spot.position.set(0, 9, stageZ + 8);
  spot.target.position.set(0, 1.5, stageZ);
  scene.add(spot, spot.target);

  if (L.lighting === "fairy") {
    const bulbs: THREE.Matrix4[] = [];
    for (let x = -w / 2 + 1; x <= w / 2 - 1; x += 1.6)
      for (let z = stageZ + 2; z <= entranceZ - 1; z += 1.6) bulbs.push(at(x, 4.6 + Math.sin(x * 0.7) * 0.25, z));
    scene.add(instanced(new THREE.SphereGeometry(0.06, 6, 4), new THREE.MeshBasicMaterial({ color: "#ffd9a0" }), bulbs, false));
    const glow = new THREE.PointLight("#ffcf8a", 30, 40, 1.5);
    glow.position.set(0, 4.4, (stageZ + entranceZ) / 2);
    scene.add(glow);
  } else if (L.lighting === "candle") {
    scene.add(instanced(new THREE.CylinderGeometry(0.035, 0.035, 0.22).translate(0, 0.11, 0), new THREE.MeshBasicMaterial({ color: "#ffe2b0" }), candles, false));
    for (const s of [-1, 1]) {
      const p = new THREE.PointLight("#ffb766", 18, 22, 1.6);
      p.position.set(s * w * 0.25, 1.6, (stageZ + entranceZ) / 2);
      scene.add(p);
    }
  } else {
    for (const s of [-1, 1]) {
      const p = new THREE.PointLight("#ffd29a", 22, 30, 1.5);
      p.position.set(s * w * 0.28, 5, (stageZ + entranceZ) / 2);
      scene.add(p);
    }
  }

  return { bounds: { w, d }, slots, walls };
}
