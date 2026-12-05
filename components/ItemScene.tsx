"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { checkFit, clampToSpace, footprint } from "@/lib/fit";
import { modelSize, type ModelSize } from "@/lib/model-size";
import type { Item, Placement, Space } from "@/lib/types";

/**
 * The event space in 3D, to scale (1 unit = 1 m), with the vendors' items where the planner placed them.
 * Items with a Hi3D model (Item.modelUrl) load the GLB, scaled by the item's measured height; the others
 * show a simple stand-in shape at their typed size. Drag an item to move it (snaps to 5 cm and stays
 * inside the space), drag elsewhere to look around. Tint recolours the model without regenerating it.
 * Fit is still decided by checkFit on the typed sizes; a red outline marks an item that does not fit.
 *
 * Coordinates: placement xCm → x, zCm (towards the back) → −z. The back wall is at −z, guests stand at +z.
 */

export type CameraView = "front" | "eye" | "top";

export interface ItemSceneHandle {
  capture: () => string | null;
  view: (v: CameraView) => void;
}

export interface ItemSceneProps {
  space: Space;
  placements: Placement[];
  items: Item[];
  selectedId?: string | null;
  onSelect?: (placementId: string) => void;
  /** Leave out for a view-only scene (client page, item preview). */
  onMove?: (placementId: string, xCm: number, zCm: number) => void;
  /** Reports each loaded model's size test, or null with an error when the GLB could not be loaded. */
  onModelSize?: (itemId: string, size: ModelSize | null, error?: string) => void;
  /** Hide the room (walls, grid) to show a single item. */
  bare?: boolean;
  className?: string;
}

/* ───────── shared GLB cache (one download and decode per file, reused by every scene) ───────── */

interface LoadedModel {
  scene: THREE.Group;
  box: THREE.Box3;
}

const modelCache = new Map<string, Promise<LoadedModel>>();
let loader: GLTFLoader | null = null;

function loadModel(url: string): Promise<LoadedModel> {
  let p = modelCache.get(url);
  if (!p) {
    loader ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    p = loader.loadAsync(url).then((gltf: GLTF) => {
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        // Hi3D meshes come without normals; smooth ones look right after the mesh is shrunk.
        if (!m.geometry.getAttribute("normal")) m.geometry.computeVertexNormals();
        for (const mat of asArray(m.material)) {
          (mat as THREE.MeshStandardMaterial).flatShading = false;
          mat.needsUpdate = true;
        }
      });
      gltf.scene.updateMatrixWorld(true);
      return { scene: gltf.scene, box: new THREE.Box3().setFromObject(gltf.scene) };
    });
    p.catch(() => modelCache.delete(url)); // let a later scene try again
    modelCache.set(url, p);
  }
  return p;
}

const asArray = <T,>(x: T | T[]): T[] => (Array.isArray(x) ? x : [x]);

/* ───────── tint: keep the model's shading, take the colour from the tint ───────── */

interface TintUniforms {
  uTint: { value: THREE.Color };
  uTintAmount: { value: number };
}

function makeTintable(mat: THREE.MeshStandardMaterial): TintUniforms {
  const u: TintUniforms = { uTint: { value: new THREE.Color(1, 1, 1) }, uTintAmount: { value: 0 } };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTint = u.uTint;
    shader.uniforms.uTintAmount = u.uTintAmount;
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 uTint;\nuniform float uTintAmount;")
      .replace(
        "#include <map_fragment>",
        // brightness of the texture (linear) times the tint; 0.6 ≈ an ivory surface, so light items take the tint as picked
        "#include <map_fragment>\n{ float tl = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)); diffuseColor.rgb = mix(diffuseColor.rgb, uTint * clamp(tl / 0.6, 0.0, 1.6), uTintAmount); }",
      );
  };
  mat.customProgramCacheKey = () => "protodrop-tint";
  return u;
}

/* ───────── stand-in shapes for items without a model, sized to the typed box ───────── */

function standIn(it: Item, mat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const W = it.widthCm / 100;
  const D = it.depthCm / 100;
  const H = it.heightCm / 100;
  const add = (geo: THREE.BufferGeometry, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    g.add(m);
    return m;
  };
  const cat = it.category.toLowerCase();
  if (cat === "arch" && W > D) {
    const r = Math.min(D / 2, W * 0.06);
    const R = Math.max(0.05, Math.min((W - 2 * r) / 2, H - 2 * r));
    const cy = H - R - r;
    add(new THREE.CylinderGeometry(r, r, cy, 12), -R, cy / 2, 0);
    add(new THREE.CylinderGeometry(r, r, cy, 12), R, cy / 2, 0);
    add(new THREE.TorusGeometry(R, r, 10, 28, Math.PI), 0, cy, 0);
  } else if (cat === "lighting") {
    add(new THREE.SphereGeometry(0.5, 20, 14), 0, H / 2, 0).scale.set(W, H, D);
  } else if (cat === "florals") {
    const top = Math.min(W, D, H * 0.6);
    const stem = H - top;
    add(new THREE.CylinderGeometry(top * 0.08, top * 0.14, stem, 10), 0, stem / 2, 0);
    add(new THREE.SphereGeometry(0.5, 16, 12), 0, stem + top / 2, 0).scale.set(W, top, D);
  } else if (cat === "signage") {
    const board = Math.min(H * 0.45, W * 1.2);
    add(new THREE.BoxGeometry(W, board, Math.min(D, 0.03)), 0, H - board / 2, 0);
    add(new THREE.BoxGeometry(0.03, H - board, 0.03), -W * 0.35, (H - board) / 2, 0);
    add(new THREE.BoxGeometry(0.03, H - board, 0.03), W * 0.35, (H - board) / 2, 0);
  } else if (cat === "table decor") {
    add(new THREE.CylinderGeometry(W / 2, W / 2, H, 20), 0, H / 2, 0).scale.set(1, 1, D / W);
  } else {
    add(new THREE.BoxGeometry(W, H, D), 0, H / 2, 0);
  }
  return g;
}

/* ───────── per-placement node ───────── */

interface Node {
  key: string;
  group: THREE.Group;
  pick: THREE.Mesh;
  outline: THREE.LineSegments;
  outlineMat: THREE.LineBasicMaterial;
  footprint: THREE.LineLoop;
  footprintMat: THREE.LineBasicMaterial;
  /** Red patch on the floor under an item that does not fit. */
  warn: THREE.Mesh;
  /** Stand-in material, or null once the model is in. */
  plainMat: THREE.MeshStandardMaterial | null;
  tints: TintUniforms[];
  /** Current tint, applied again to the model's materials when the model arrives after the stand-in. */
  tint: string | null;
  owned: (THREE.BufferGeometry | THREE.Material)[];
  disposed: boolean;
}

const itemKey = (it: Item) => [it.id, it.modelUrl, it.widthCm, it.depthCm, it.heightCm, it.category, it.colours.join(",")].join("|");

const FLOOR = "#a99d89";
const GRID = "#958975";
const WALL = "#c4b7a3";
const SELECTED = "#ece6da";
const BAD = "#f87171";
const FOOT = "#8a7f6c";

/* ───────── component ───────── */

interface Ctx {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  room: THREE.Group;
  itemsRoot: THREE.Group;
  sun: THREE.DirectionalLight;
  nodes: Map<string, Node>;
  invalidate: () => void;
  setView: (v: CameraView) => void;
}

const ItemScene = forwardRef<ItemSceneHandle, ItemSceneProps>(function ItemScene(props, ref) {
  const { space, placements, items, selectedId, bare = false, className = "" } = props;
  const mountRef = useRef<HTMLDivElement>(null);
  const ctxRef = useRef<Ctx | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const spaceKey = `${space.kind}|${space.widthCm}|${space.depthCm}|${space.heightCm}|${bare}`;

  useImperativeHandle(ref, () => ({
    capture: () => {
      const c = ctxRef.current;
      if (!c) return null;
      c.renderer.render(c.scene, c.camera);
      return c.renderer.domElement.toDataURL("image/jpeg", 0.85);
    },
    view: (v) => ctxRef.current?.setView(v),
  }));

  /* renderer, camera, controls, lights, drag handling: once per mount */
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      mount.innerHTML = '<div style="padding:24px;font-size:14px;color:#948e82">3D needs WebGL, which this browser has turned off.</div>';
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.touchAction = "none";
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#1e1d1a");
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.55;
    pmrem.dispose();
    scene.add(new THREE.HemisphereLight(0xfff6e8, 0x6b6253, 0.9));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    scene.add(sun, sun.target);

    const room = new THREE.Group();
    const itemsRoot = new THREE.Group();
    scene.add(room, itemsRoot);

    const camera = new THREE.PerspectiveCamera(42, 1, 0.05, 500);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI * 0.495;

    let dirty = true;
    const invalidate = () => (dirty = true);

    /** Area the placed items cover, in metres (three.js x/z), or null when nothing is placed. */
    const itemBounds = () => {
      const p = propsRef.current;
      const byId = new Map(p.items.map((i) => [i.id, i]));
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, h = 0;
      for (const pl of p.placements) {
        const it = byId.get(pl.itemId);
        if (!it) continue;
        const f = footprint(it, pl.rotationDeg);
        const x = pl.xCm / 100;
        const z = -pl.zCm / 100;
        minX = Math.min(minX, x - f.w / 200);
        maxX = Math.max(maxX, x + f.w / 200);
        minZ = Math.min(minZ, z - f.d / 200);
        maxZ = Math.max(maxZ, z + f.d / 200);
        h = Math.max(h, it.heightCm / 100);
      }
      return Number.isFinite(minX) ? { cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, w: maxX - minX, d: maxZ - minZ, h, front: maxZ } : null;
    };

    const setView = (v: CameraView) => {
      const s = propsRef.current.space;
      const W = s.widthCm / 100;
      const D = (s.kind === "table" ? s.widthCm : s.depthCm) / 100;
      const span = Math.max(W, D, 1.5);
      const f = itemBounds();
      if (v === "eye") {
        // a guest's eyes: seated at the edge of a table, or standing a few metres in front of the items
        if (s.kind === "table") {
          camera.position.set(0, 0.42, D / 2 + 0.45);
          controls.target.set(0, 0.15, 0);
        } else if (f) {
          camera.position.set(f.cx, 1.6, Math.min(f.front + Math.max(3, f.w * 0.9), D / 2 + 1.5));
          controls.target.set(f.cx, Math.min(f.h * 0.55, 1.4), f.cz);
        } else {
          camera.position.set(0, 1.6, D / 2 + Math.min(1.5, span * 0.2));
          controls.target.set(0, 1.3, -D / 2);
        }
      } else if (v === "top") {
        camera.position.set(0, span * 1.4 + (f?.h ?? 0) + 1, span * 0.01);
        controls.target.set(0, 0, 0);
      } else if (f && s.kind !== "table") {
        // frame the placed items, from the front and a little to the right
        const size = Math.max(f.w, f.d, f.h, 2.5);
        controls.target.set(f.cx, Math.min(f.h * 0.4, 1.2), f.cz);
        camera.position.copy(controls.target).add(new THREE.Vector3(0.3, 0.45, 1).normalize().multiplyScalar(size * 1.7));
      } else {
        controls.target.set(0, Math.min(s.heightCm / 200, 0.6), -D * 0.05);
        camera.position.copy(controls.target).add(new THREE.Vector3(0.3, 0.55, 1).normalize().multiplyScalar(span * 1.5));
      }
      controls.minDistance = 0.3;
      controls.maxDistance = span * 4;
      controls.update();
      invalidate();
    };

    const resize = () => {
      const w = mount.clientWidth;
      const h = mount.clientHeight;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = "100%";
      renderer.domElement.style.height = "100%";
      camera.aspect = w / Math.max(h, 1);
      camera.updateProjectionMatrix();
      invalidate();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    // render only when something changed: idle laptops and phones stay cool
    let raf = 0;
    const loop = () => {
      const moved = controls.update();
      if (moved || dirty) {
        dirty = false;
        renderer.render(scene, camera);
      }
      raf = requestAnimationFrame(loop);
    };

    /* dragging items on the floor */
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hit = new THREE.Vector3();
    let drag: { id: string; dx: number; dz: number; pointer: number } | null = null;

    const setRay = (e: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
    };
    const pickAt = (e: PointerEvent): string | null => {
      setRay(e);
      const c = ctxRef.current;
      if (!c) return null;
      const picks = [...c.nodes.values()].map((n) => n.pick);
      const h = ray.intersectObjects(picks, false)[0];
      return (h?.object.userData.placementId as string | undefined) ?? null;
    };

    const onDown = (e: PointerEvent) => {
      const p = propsRef.current;
      if (e.button !== 0 && e.pointerType === "mouse") return;
      const id = pickAt(e);
      if (!id) return;
      p.onSelect?.(id);
      const pl = p.placements.find((x) => x.id === id);
      if (!p.onMove || !pl || !ray.ray.intersectPlane(floor, hit)) return;
      controls.enabled = false; // runs before OrbitControls' own listener (capture phase), so no orbit starts
      drag = { id, dx: pl.xCm / 100 - hit.x, dz: -pl.zCm / 100 - hit.z, pointer: e.pointerId };
      renderer.domElement.setPointerCapture(e.pointerId);
      renderer.domElement.style.cursor = "grabbing";
    };
    const onMove = (e: PointerEvent) => {
      const p = propsRef.current;
      if (!drag) {
        if (p.onMove && e.pointerType === "mouse") renderer.domElement.style.cursor = pickAt(e) ? "grab" : "";
        return;
      }
      if (e.pointerId !== drag.pointer) return;
      setRay(e);
      if (!ray.ray.intersectPlane(floor, hit)) return;
      const pl = p.placements.find((x) => x.id === drag!.id);
      const it = pl && p.items.find((i) => i.id === pl.itemId);
      if (!pl || !it) return;
      const snap = (n: number) => Math.round(n / 5) * 5;
      const want = { xCm: snap((hit.x + drag.dx) * 100), zCm: snap(-(hit.z + drag.dz) * 100), rotationDeg: pl.rotationDeg };
      const c = clampToSpace(it, p.space, want);
      const xCm = snap(c.xCm);
      const zCm = snap(c.zCm);
      if (xCm !== pl.xCm || zCm !== pl.zCm) p.onMove?.(pl.id, xCm, zCm);
    };
    const onUp = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.pointer) return;
      drag = null;
      controls.enabled = true;
      renderer.domElement.style.cursor = "";
      if (renderer.domElement.hasPointerCapture(e.pointerId)) renderer.domElement.releasePointerCapture(e.pointerId);
    };
    const el = renderer.domElement;
    el.addEventListener("pointerdown", onDown, { capture: true });
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);

    ctxRef.current = { renderer, scene, camera, controls, room, itemsRoot, sun, nodes: new Map(), invalidate, setView };
    resize();
    loop();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      el.removeEventListener("pointerdown", onDown, { capture: true });
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      controls.dispose();
      const c = ctxRef.current;
      if (c) {
        for (const n of c.nodes.values()) disposeNode(n);
        disposeGroup(c.room);
      }
      envTex.dispose();
      renderer.dispose();
      ctxRef.current = null;
      mount.innerHTML = "";
    };
  }, []);

  /* the space: floor with a 1 m grid, back wall, height limit; reframe the camera when it changes */
  useEffect(() => {
    const c = ctxRef.current;
    if (!c) return;
    disposeGroup(c.room);
    c.room.clear();
    const W = space.widthCm / 100;
    const D = (space.kind === "table" ? space.widthCm : space.depthCm) / 100;
    const H = space.heightCm / 100;
    const span = Math.max(W, D, 1.5);
    const own = <T extends THREE.Object3D>(o: T) => (c.room.add(o), o);

    if (bare) {
      const catcher = own(new THREE.Mesh(new THREE.PlaneGeometry(span * 3, span * 3), new THREE.ShadowMaterial({ opacity: 0.35 })));
      catcher.rotation.x = -Math.PI / 2;
      catcher.receiveShadow = true;
    } else {
      if (space.kind === "table") {
        const top = own(new THREE.Mesh(new THREE.CylinderGeometry(W / 2, W / 2, 0.04, 64), new THREE.MeshStandardMaterial({ color: "#f3efe7", roughness: 0.9 })));
        top.position.y = -0.02;
        top.receiveShadow = true;
        const skirt = own(new THREE.Mesh(new THREE.CylinderGeometry(W / 2, W / 2 + 0.02, 0.72, 64, 1, true), new THREE.MeshStandardMaterial({ color: "#e4ddd0", roughness: 1 })));
        skirt.position.y = -0.4;
        own(ring(W / 2, H, "#948e82"));
      } else {
        const fl = own(new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ color: FLOOR, roughness: 0.95 })));
        fl.rotation.x = -Math.PI / 2;
        fl.receiveShadow = true;
        own(grid(W, D));
        const wall = own(new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshStandardMaterial({ color: WALL, roughness: 1 })));
        wall.position.set(0, H / 2, -D / 2);
        wall.receiveShadow = true;
        // height limit: a line where the ceiling (or the stage's allowed height) is
        own(rect(W, D, H, "#948e82"));
      }
    }

    const s = c.sun.shadow.camera;
    s.left = s.bottom = -span * 0.75;
    s.right = s.top = span * 0.75;
    s.near = 0.1;
    s.far = span * 4;
    s.updateProjectionMatrix();
    c.sun.position.set(span * 0.4, span * 1.2, span * 0.8);
    c.sun.target.position.set(0, 0, 0);
    c.setView("front");
    c.invalidate();
  }, [spaceKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /* items: build what is new, move and recolour what is there, remove what is gone */
  useEffect(() => {
    const c = ctxRef.current;
    if (!c) return;
    const byId = new Map(items.map((i) => [i.id, i]));
    const seen = new Set<string>();
    for (const p of placements) {
      const it = byId.get(p.itemId);
      if (!it) continue;
      seen.add(p.id);
      let n = c.nodes.get(p.id);
      if (n && n.key !== itemKey(it)) {
        c.itemsRoot.remove(n.group);
        disposeNode(n);
        n = undefined;
      }
      if (!n) {
        n = buildNode(it, p.id, () => c.invalidate(), (size, err) => propsRef.current.onModelSize?.(it.id, size, err));
        c.nodes.set(p.id, n);
        c.itemsRoot.add(n.group);
      }
      n.group.position.set(p.xCm / 100, 0, -p.zCm / 100);
      n.group.rotation.y = (-p.rotationDeg * Math.PI) / 180;
      n.tint = p.tint;
      applyTint(n);
      n.plainMat?.color.set(p.tint ?? it.colours[0] ?? "#948e82");
      const fits = checkFit(it, space, p).fits;
      const sel = p.id === selectedId;
      n.outline.visible = sel || !fits;
      n.warn.visible = !fits;
      n.outlineMat.color.set(fits ? SELECTED : BAD);
      n.footprintMat.color.set(fits ? (sel ? SELECTED : FOOT) : BAD);
      n.footprintMat.opacity = sel || !fits ? 1 : 0.55;
    }
    for (const [id, n] of c.nodes) {
      if (seen.has(id)) continue;
      c.itemsRoot.remove(n.group);
      disposeNode(n);
      c.nodes.delete(id);
    }
    c.invalidate();
  }, [placements, items, selectedId, spaceKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={mountRef} className={`h-full w-full ${className}`} />;
});

export default ItemScene;

/* ───────── helpers ───────── */

function buildNode(it: Item, placementId: string, invalidate: () => void, report: (s: ModelSize | null, err?: string) => void): Node {
  const W = it.widthCm / 100;
  const D = it.depthCm / 100;
  const H = it.heightCm / 100;
  const group = new THREE.Group();
  const owned: (THREE.BufferGeometry | THREE.Material)[] = [];

  // invisible box used for picking, so a drag does not have to test every triangle of the model
  const pickGeo = new THREE.BoxGeometry(W, H, D);
  const pickMat = new THREE.MeshBasicMaterial();
  const pick = new THREE.Mesh(pickGeo, pickMat);
  pick.position.y = H / 2;
  pick.visible = false;
  pick.userData.placementId = placementId;
  group.add(pick);

  // outline of the typed size (shown when selected or not fitting) and its footprint on the floor
  const edgeGeo = new THREE.EdgesGeometry(pickGeo);
  const outlineMat = new THREE.LineBasicMaterial({ color: SELECTED });
  const outline = new THREE.LineSegments(edgeGeo, outlineMat);
  outline.position.y = H / 2;
  group.add(outline);
  const footGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-W / 2, 0.004, -D / 2),
    new THREE.Vector3(W / 2, 0.004, -D / 2),
    new THREE.Vector3(W / 2, 0.004, D / 2),
    new THREE.Vector3(-W / 2, 0.004, D / 2),
  ]);
  const footprintMat = new THREE.LineBasicMaterial({ color: FOOT, transparent: true, opacity: 0.55 });
  const footprint = new THREE.LineLoop(footGeo, footprintMat);
  group.add(footprint);
  const warnGeo = new THREE.PlaneGeometry(W, D);
  const warnMat = new THREE.MeshBasicMaterial({ color: BAD, transparent: true, opacity: 0.3, depthWrite: false });
  const warn = new THREE.Mesh(warnGeo, warnMat);
  warn.rotation.x = -Math.PI / 2;
  warn.position.y = 0.006;
  warn.visible = false;
  group.add(warn);
  owned.push(pickGeo, pickMat, edgeGeo, outlineMat, footGeo, footprintMat, warnGeo, warnMat);

  const plainMat = new THREE.MeshStandardMaterial({ color: it.colours[0] ?? "#948e82", roughness: 0.85, transparent: !!it.modelUrl, opacity: it.modelUrl ? 0.35 : 1 });
  const stand = standIn(it, plainMat);
  stand.traverse((o) => (o as THREE.Mesh).isMesh && owned.push((o as THREE.Mesh).geometry));
  owned.push(plainMat);
  group.add(stand);

  const node: Node = { key: itemKey(it), group, pick, outline, outlineMat, footprint, footprintMat, warn, plainMat, tints: [], tint: null, owned, disposed: false };

  if (it.modelUrl) {
    loadModel(it.modelUrl)
      .then(({ scene, box }) => {
        if (node.disposed) return;
        const size = box.getSize(new THREE.Vector3());
        const m = modelSize(size, it);
        if (!m) throw new Error("The model is empty.");
        const center = box.getCenter(new THREE.Vector3());
        const model = scene.clone(true);
        model.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          const tintable = (mat: THREE.Material) => {
            const copy = (mat as THREE.MeshStandardMaterial).clone();
            node.tints.push(makeTintable(copy));
            owned.push(copy);
            return copy;
          };
          mesh.material = Array.isArray(mesh.material) ? mesh.material.map(tintable) : tintable(mesh.material);
        });
        applyTint(node);
        const holder = new THREE.Group();
        holder.scale.setScalar(m.scale);
        model.position.set(-center.x, -box.min.y, -center.z);
        holder.add(model);
        group.remove(stand);
        group.add(holder);
        node.plainMat = null;
        report(m);
        invalidate();
      })
      .catch((e: unknown) => {
        if (node.disposed) return;
        plainMat.transparent = false;
        plainMat.opacity = 1;
        plainMat.needsUpdate = true;
        report(null, e instanceof Error ? e.message : "Could not load the model.");
        invalidate();
      });
  }
  return node;
}

function applyTint(n: Node) {
  for (const u of n.tints) {
    if (n.tint) u.uTint.value.set(n.tint);
    u.uTintAmount.value = n.tint ? 1 : 0;
  }
}

function disposeNode(n: Node) {
  n.disposed = true;
  for (const x of n.owned) x.dispose();
}

function disposeGroup(g: THREE.Object3D) {
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose?.();
    for (const mat of m.material ? asArray(m.material) : []) mat.dispose();
  });
}

function grid(W: number, D: number): THREE.LineSegments {
  const pts: THREE.Vector3[] = [];
  for (let x = Math.ceil(-W / 2); x <= W / 2; x++) pts.push(new THREE.Vector3(x, 0.002, -D / 2), new THREE.Vector3(x, 0.002, D / 2));
  for (let z = Math.ceil(-D / 2); z <= D / 2; z++) pts.push(new THREE.Vector3(-W / 2, 0.002, z), new THREE.Vector3(W / 2, 0.002, z));
  return new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: GRID }));
}

function rect(W: number, D: number, y: number, color: string): THREE.LineLoop {
  const pts = [new THREE.Vector3(-W / 2, y, -D / 2), new THREE.Vector3(W / 2, y, -D / 2), new THREE.Vector3(W / 2, y, D / 2), new THREE.Vector3(-W / 2, y, D / 2)];
  return new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color, dashSize: 0.2, gapSize: 0.15 })).computeLineDistances();
}

function ring(r: number, y: number, color: string): THREE.LineLoop {
  const pts = Array.from({ length: 64 }, (_, i) => new THREE.Vector3(Math.cos((i / 64) * Math.PI * 2) * r, y, Math.sin((i / 64) * Math.PI * 2) * r));
  return new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color, dashSize: 0.05, gapSize: 0.04 })).computeLineDistances();
}
