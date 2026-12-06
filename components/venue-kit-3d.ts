import * as THREE from "three";
import { loadModel } from "@/lib/glb";
import { courtLines, gardenLayout, hallPieces, kitParts, roofRiseCm, type GardenKit, type HallKit, type KitPart, type VenueKit } from "@/lib/venue-kit";
import type { Space } from "@/lib/types";

/**
 * Draws a venue kit (lib/venue-kit) in three.js, 1 unit = 1 m, same axes as ItemScene: the back of the room is at −z,
 * the guests at +z. Everything is geometry at the measured size: the hall's stage end and windows are modelled in 3D
 * from the photo (recessed stage, folded curtains, doors, sash windows in deep reveals), so they keep their depth from
 * any angle. A kit element can still use a photo crop as a flat texture, or a Hi3D model, but the village hall uses
 * neither, so nothing here costs credits.
 */

export interface BuiltKit {
  group: THREE.Group;
  /** Roof trusses and lights: ItemScene hides them while the camera is above the walls, so the overview is not blocked. */
  trusses: THREE.Group;
  /** Top of the walls in metres (Infinity outdoors). */
  eaves: number;
  /**
   * What stands on a wall: shown only while the camera is on the room's side of that wall. Walls face inwards only,
   * so from outside a wall disappears, and its windows, doors and boards must go with it instead of floating.
   */
  sides: { group: THREE.Group; seenFrom: (camera: THREE.Vector3) => boolean }[];
  dispose: () => void;
}

type Owned = THREE.BufferGeometry | THREE.Material | THREE.Texture;

interface Kit3D {
  keep: <T extends Owned>(x: T) => T;
  std: (color: string, roughness?: number) => THREE.MeshStandardMaterial;
  /** Load a photo texture; the material shows its own colour until it arrives, and keeps it if the file is missing. */
  photo: (url: string, mat: THREE.MeshStandardMaterial) => void;
  isDisposed: () => boolean;
  invalidate: () => void;
}

export function buildKit(kit: VenueKit, space: Space, invalidate: () => void): BuiltKit {
  const owned: Owned[] = [];
  let disposed = false;
  const keep = <T extends Owned>(x: T) => (owned.push(x), x);
  const loader = new THREE.TextureLoader();
  const k: Kit3D = {
    keep,
    std: (color, roughness = 0.9) => keep(new THREE.MeshStandardMaterial({ color, roughness })),
    photo: (url, mat) => {
      loader.load(
        url,
        (tex) => {
          if (disposed) return tex.dispose();
          keep(tex);
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = 8;
          mat.map = tex;
          mat.color.set("#ffffff");
          mat.needsUpdate = true;
          invalidate();
        },
        undefined,
        () => {
          /* keep the plain colour */
        },
      );
    },
    isDisposed: () => disposed,
    invalidate,
  };
  const built = kit.type === "garden" ? buildGarden(kit, space, k) : buildHall(kit, space, k);
  return {
    ...built,
    dispose: () => {
      disposed = true;
      for (const o of owned) o.dispose();
    },
  };
}

/* ═════════ hall ═════════ */

function buildHall(kit: HallKit, space: Space, k: Kit3D): Omit<BuiltKit, "dispose"> {
  const { keep, std } = k;
  const W = space.widthCm / 100;
  const D = space.depthCm / 100;
  const H = space.heightCm / 100;
  const rise = roofRiseCm(kit, space) / 100;
  const group = new THREE.Group();
  const trusses = new THREE.Group();
  group.add(trusses);
  const c = kit.colours;

  /* floor: boards along the hall (or carpet, or tiles), then the court lines at their real size */
  const pcFloor = hallPieces(kit);
  const finishKind = pcFloor.floorFinish ?? "boards";
  const accent = pcFloor.floorAccent ?? "#2f3a6b";
  const floorTex = keep(finishKind === "carpet" ? carpetTexture(c.floor, accent) : finishKind === "tiles" ? tileTexture(c.floor, accent) : boardTexture(c.floor));
  const tile = finishKind === "carpet" ? CARPET_TILE_M : finishKind === "tiles" ? TILE_TILE_M : BOARD_TILE_M;
  floorTex.repeat.set(W / tile, D / tile);
  const floor = new THREE.Mesh(keep(new THREE.PlaneGeometry(W, D)), keep(new THREE.MeshStandardMaterial({ map: floorTex, roughness: finishKind === "carpet" ? 0.95 : finishKind === "tiles" ? 0.25 : 0.5 })));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);
  const lineMat = std(c.line, 0.7);
  const pc = hallPieces(kit);
  for (const l of pc.courtLines ? courtLines(space) : []) {
    const m = new THREE.Mesh(keep(new THREE.PlaneGeometry(l.wCm / 100, l.dCm / 100)), lineMat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(l.xCm / 100, 0.003, -l.zCm / 100);
    m.receiveShadow = true;
    group.add(m);
  }

  /* walls: left, right and the open front. The back is the stage end element. */
  const wallMat = std(c.wall, 1);
  const dadoMat = std(c.dado, 1);
  const skirtMat = std(c.skirting, 0.8);
  const DADO = dadoHeight(H);
  const SKIRT = SKIRT_M;
  /** A wall `len` long; `holes` are window openings above the dado (x along the wall from its middle, y from the floor). */
  const wall = (len: number, holes: { x: number; w: number; y0: number; y1: number }[] = []) => {
    const g = new THREE.Group();
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, y: number, z = 0) => {
      const m = new THREE.Mesh(keep(geo), mat);
      m.position.set(0, y, z);
      m.receiveShadow = true;
      g.add(m);
    };
    if (holes.length) {
      const V = (a: number, b: number) => new THREE.Vector2(a, b);
      const upper = new THREE.Shape([V(-len / 2, DADO), V(len / 2, DADO), V(len / 2, H), V(-len / 2, H)]);
      for (const o of holes) {
        const y0 = Math.max(o.y0, DADO + 0.02);
        const y1 = Math.min(o.y1, H - 0.05);
        if (y1 > y0) upper.holes.push(new THREE.Path([V(o.x - o.w / 2, y0), V(o.x - o.w / 2, y1), V(o.x + o.w / 2, y1), V(o.x + o.w / 2, y0)]));
      }
      add(new THREE.ShapeGeometry(upper), wallMat, 0);
    } else add(new THREE.PlaneGeometry(len, H - DADO), wallMat, DADO + (H - DADO) / 2);
    add(new THREE.PlaneGeometry(len, DADO - SKIRT), dadoMat, SKIRT + (DADO - SKIRT) / 2);
    add(new THREE.BoxGeometry(len, 0.05, 0.03), skirtMat, DADO, 0.015); // dado rail
    add(new THREE.BoxGeometry(len, SKIRT, 0.025), skirtMat, SKIRT / 2, 0.0125);
    return g;
  };
  // the windows are set into the long walls, so each wall gets an opening behind each of its windows (see windowUnit)
  const parts = kitParts(kit, space);
  const openingsOn = (side: -1 | 1) =>
    kit.elements.window.photoUrl || kit.elements.window.modelUrl
      ? []
      : parts
          .filter((p) => p.element === "window" && Math.sign(p.xCm) === side)
          .map((p) => {
            const o = windowOpening(p.widthCm / 100, p.heightCm / 100);
            // the left wall's own x runs towards the back of the hall (the part's zCm), the right wall's towards the front
            return { x: (-side * p.zCm) / 100, w: o.w, y0: p.yCm / 100 + o.y0, y1: p.yCm / 100 + o.y1 };
          });
  const left = wall(D, openingsOn(-1));
  left.position.x = -W / 2;
  left.rotation.y = Math.PI / 2;
  const right = wall(D, openingsOn(1));
  right.position.x = W / 2;
  right.rotation.y = -Math.PI / 2;
  const front = wall(W);
  front.position.z = D / 2;
  front.rotation.y = Math.PI;
  group.add(left, right, front);

  /* roof: two slopes of boards running along the hall, and the front gable, facing inwards only */
  const planks = keep(plankTexture(c.roof));
  planks.repeat.set(1 / PLANK_TILE_M, 1 / PLANK_TILE_M);
  // the underside of a roof gets light bounced off the floor, which the scene's lights do not do: glow a little instead
  const flatCeiling = rise <= 0;
  const roof = flatCeiling
    ? keep(new THREE.MeshStandardMaterial({ color: c.roof, roughness: 0.9, emissive: c.roof, emissiveIntensity: 0.35 })) // inward only, so the overview sees in
    : keep(new THREE.MeshStandardMaterial({ map: planks, roughness: 0.85, emissive: c.roof, emissiveIntensity: 0.22 }));
  const x = W / 2;
  const z = D / 2;
  const top = H + rise;
  const L = Math.hypot(x, rise);
  const quad = (pts: number[], uv: number[], mat: THREE.Material) => {
    const geo = keep(new THREE.BufferGeometry());
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    geo.computeVertexNormals();
    group.add(new THREE.Mesh(geo, mat));
  };
  // u runs along the hall, v up the slope (metres)
  // prettier-ignore
  quad([-x, H, z,  0, top, -z,  0, top, z,   -x, H, z,  -x, H, -z,  0, top, -z], [z, 0, -z, L, z, L,  z, 0, -z, 0, -z, L], roof); // left slope
  // prettier-ignore
  quad([x, H, z,  0, top, z,  0, top, -z,   x, H, z,  0, top, -z,  x, H, -z], [z, 0, z, L, -z, L,  z, 0, -z, L, -z, 0], roof); // right slope
  quad([-x, H, z, 0, top, z, x, H, z], [0, 0, 0, 0, 0, 0], wallMat); // front gable

  /* what stands on the left, right and back walls goes when the camera is outside that wall */
  const onLeft = new THREE.Group();
  const onRight = new THREE.Group();
  const onBack = new THREE.Group();
  group.add(onLeft, onRight, onBack);
  const sides: BuiltKit["sides"] = [
    { group: onLeft, seenFrom: (p) => p.x > -W / 2 },
    { group: onRight, seenFrom: (p) => p.x < W / 2 },
    { group: onBack, seenFrom: (p) => p.z > -D / 2 },
  ];

  /* the pieces: a Hi3D model if the kit has one, else shapes with the photo crop, else the pieces modelled in 3D */
  for (const part of parts) {
    const holder = new THREE.Group();
    holder.position.set(part.xCm / 100, part.yCm / 100, -part.zCm / 100);
    holder.rotation.y = (-part.rotationDeg * Math.PI) / 180;
    const stand = hallPiece(kit, part, k);
    holder.add(stand);
    (part.element === "truss" ? trusses : part.element === "window" ? (part.xCm < 0 ? onLeft : onRight) : onBack).add(holder);
    const url = kit.elements[part.element].modelUrl;
    if (url) swapInModel(url, part, holder, stand, k);
  }

  if (hallPieces(kit).ceiling === "coffered") cofferedCeiling(trusses, W, D, H, c, k);
  hallDressing(kit, space, { left: onLeft, right: onRight }, trusses, k);
  chandeliers(trusses, W, D, H, hallPieces(kit).chandeliers ?? 0, k);
  return { group, trusses, eaves: H, sides };
}

/** Replace a piece's shapes with its Hi3D model once the file is in, sized to the piece's place. */
function swapInModel(url: string, part: KitPart, holder: THREE.Group, stand: THREE.Object3D, k: Kit3D) {
  loadModel(url)
    .then(({ scene, box }) => {
      if (k.isDisposed()) return;
      const size = box.getSize(new THREE.Vector3());
      if (!(size.x > 0 && size.y > 0)) return;
      const centre = box.getCenter(new THREE.Vector3());
      const sx = part.widthCm / 100 / size.x;
      const sy = part.heightCm / 100 / size.y;
      const inner = new THREE.Group();
      // "stretch" fills the place it has to close; depth follows the width so the piece keeps its thickness
      if (part.fit === "height") inner.scale.setScalar(sy);
      else inner.scale.set(sx, sy, sx);
      const model = scene.clone(true); // shares the cached geometry and materials; nothing here to dispose
      model.position.set(-centre.x, -box.min.y, part.anchor === "front" ? -box.max.z : part.anchor === "back" ? -box.min.z : -centre.z);
      inner.add(model);
      holder.remove(stand);
      holder.add(inner);
      k.invalidate();
    })
    .catch(() => {
      /* keep the shapes */
    });
}

function hallPiece(kit: HallKit, part: KitPart, k: Kit3D): THREE.Group {
  const { keep, std } = k;
  const g = new THREE.Group();
  const w = part.widthCm / 100;
  const h = part.heightCm / 100;
  const box = (mat: THREE.Material, bw: number, bh: number, bd: number, x: number, y: number, z: number, rotZ = 0) => {
    const m = new THREE.Mesh(keep(new THREE.BoxGeometry(bw, bh, bd)), mat);
    m.position.set(x, y, z);
    m.rotation.z = rotZ;
    g.add(m);
    return m;
  };
  const c = kit.colours;
  const photoUrl = kit.elements[part.element].photoUrl;

  if (part.element === "truss") {
    // local frame: centred, base at the top of the walls
    const mat = std(c.timber, 0.85);
    const t = 0.18;
    box(mat, w, t, t * 1.2, 0, t / 2, 0);
    box(mat, t * 0.9, h, t, 0, h / 2, 0);
    const len = Math.hypot(w / 2, h);
    const a = Math.atan2(h, w / 2);
    box(mat, len, t, t, -w / 4, h / 2, 0, a);
    box(mat, len, t, t, w / 4, h / 2, 0, -a);
    // tension rods from the post to the middle of each rafter, as in the photo
    const rod = std("#c9b48a", 0.4);
    const rl = Math.hypot(w / 4, h / 2);
    box(rod, rl, 0.02, 0.02, -w / 8, h / 4, 0, Math.atan2(h / 2, w / 4));
    box(rod, rl, 0.02, 0.02, w / 8, h / 4, 0, -Math.atan2(h / 2, w / 4));
    return g;
  }

  if (part.element === "window") {
    // local frame: back on the wall at z = 0, coming into the room
    if (photoUrl) {
      const mat = std(c.wall, 1); // as rough as the wall, so the crop's edge melts into it
      const pane = new THREE.Mesh(keep(new THREE.PlaneGeometry(w, h)), mat);
      pane.position.set(0, h / 2, 0.012);
      g.add(pane);
      k.photo(photoUrl, mat);
      box(std(c.skirting, 0.7), w * 0.7, 0.04, 0.08, 0, 0.02, 0.04); // sill
      return g;
    }
    windowUnit(g, kit, w, h, k);
    return g;
  }

  // stage end. Local frame: front face at z = 0, the stage goes back from there.
  const rise = roofRiseCm(kit, { widthCm: part.widthCm }) / 100;
  const eaves = h - rise;
  // timber panelling fills the gable above the walls, as in the photo
  const pc = hallPieces(kit);
  const pine = keep(boardTexture(pc.gable));
  pine.repeat.set(1 / BOARD_TILE_M, 1 / BOARD_TILE_M);
  const gable = new THREE.Shape([new THREE.Vector2(-w / 2, eaves), new THREE.Vector2(w / 2, eaves), new THREE.Vector2(0, h)]);
  g.add(new THREE.Mesh(keep(new THREE.ShapeGeometry(gable)), keep(new THREE.MeshStandardMaterial({ map: pine, roughness: 0.7 }))));

  if (photoUrl) {
    // the real end wall from the photo: stage, curtains, doors, speakers and exit signs
    const mat = std(c.wall, 0.8);
    const wallPhoto = new THREE.Mesh(keep(new THREE.PlaneGeometry(w, eaves)), mat);
    wallPhoto.position.set(0, eaves / 2, 0);
    wallPhoto.receiveShadow = true;
    g.add(wallPhoto);
    k.photo(photoUrl, mat);
    box(std(c.timber, 0.8), w, 0.12, 0.08, 0, eaves, 0.04); // beam where the wall meets the gable
    return g;
  }

  if (pc.stage) stageEnd(g, kit, w, eaves, k);
  else plainEnd(g, kit, w, eaves, k);
  box(std(c.timber, 0.8), w, 0.12, 0.08, 0, eaves, 0.04); // beam where the wall meets the gable
  return g;
}

/** An end wall with no stage: plaster, dado and skirting like the side walls. Local frame as stageEnd. */
function plainEnd(g: THREE.Group, kit: HallKit, w: number, eaves: number, k: Kit3D) {
  const { keep, std } = k;
  const c = kit.colours;
  const DADO = dadoHeight(eaves);
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, y: number, z: number) => {
    const m = new THREE.Mesh(keep(geo), mat);
    m.position.set(0, y, z);
    m.receiveShadow = true;
    g.add(m);
  };
  add(new THREE.PlaneGeometry(w, eaves - DADO), std(c.wall, 1), DADO + (eaves - DADO) / 2, 0);
  add(new THREE.PlaneGeometry(w, DADO - SKIRT_M), std(c.dado, 1), SKIRT_M + (DADO - SKIRT_M) / 2, 0);
  const trim = std(c.skirting, 0.8);
  add(new THREE.BoxGeometry(w, 0.05, 0.03), trim, DADO, 0.015);
  add(new THREE.BoxGeometry(w, SKIRT_M, 0.025), trim, SKIRT_M / 2, 0.0125);
}

/** Skirting height, and the dado line: the same on every wall of the hall. */
const SKIRT_M = 0.14;
const dadoHeight = (wallH: number) => Math.min(0.95, wallH * 0.3);

/** The glazed opening of a window unit w × h m (curtains included), in the unit's own frame: base at the sill. */
export function windowOpening(w: number, h: number): { w: number; y0: number; y1: number } {
  return { w: w * 0.62, y0: h * 0.06, y1: h * 0.9 };
}

/** A curtain w × h m hanging from its top edge, with folds `pleat` m apart that open out a little towards the hem. */
function pleatGeometry(w: number, h: number, pleat: number, depth: number, seed: number): THREE.BufferGeometry {
  const segX = Math.max(12, Math.round((w / pleat) * 6));
  const geo = new THREE.PlaneGeometry(w, h, segX, 6);
  const pos = geo.getAttribute("position");
  const rnd = lcg(seed);
  const wobble = rnd() * Math.PI * 2;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const down = 0.5 - pos.getY(i) / h; // 0 at the rail, 1 at the hem
    const amp = depth * (0.8 + 0.2 * Math.sin(x * 2.3 + wobble)) * (0.85 + 0.35 * down);
    pos.setZ(i, amp * Math.sin((2 * Math.PI * x) / pleat + wobble));
  }
  geo.computeVertexNormals();
  return geo;
}

/** Text or a sign drawn on a canvas, for exit signs. */
function signTexture(draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, w = 256, h = 96): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  draw(cv.getContext("2d")!, w, h);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Patterned curtain fabric: brown and gold, as on the hall's windows. */
function fabricTexture(base = "#6a4523"): THREE.CanvasTexture {
  const n = 256;
  const [cv, g] = canvas(n);
  g.fillStyle = base;
  g.fillRect(0, 0, n, n);
  const rnd = lcg(19);
  const cols = ["rgba(201,160,74,0.55)", "rgba(150,110,52,0.6)", "rgba(96,104,58,0.45)", "rgba(226,196,120,0.4)"];
  for (let i = 0; i < 140; i++) {
    g.fillStyle = cols[i % cols.length];
    g.beginPath();
    g.ellipse(rnd() * n, rnd() * n, 3 + rnd() * 9, 6 + rnd() * 14, rnd() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  return finish(cv);
}

/**
 * The stage end, modelled from the photo. Local frame: the wall's face at z = 0 and the room in +z; the stage is set
 * back into −z, behind the room's back edge, so the measured floor stays free. Sizes are the photo's proportions at
 * this width, except things that come in standard sizes (doors, stage height, signs).
 */
function stageEnd(g: THREE.Group, kit: HallKit, w: number, eaves: number, k: Kit3D) {
  const { keep, std } = k;
  const c = kit.colours;
  const pc = hallPieces(kit);
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = g) => {
    const m = new THREE.Mesh(keep(geo), mat);
    m.position.set(x, y, z);
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const V = (a: number, b: number) => new THREE.Vector2(a, b);

  const stageH = Math.min(0.75, eaves * 0.25);
  const frameW = 0.18;
  const ow = Math.max(2, Math.min(w * 0.5, w - 2.4)); // stage opening
  const top = eaves - 0.18;
  const depth = 3; // stage, back from the wall
  const DADO = dadoHeight(eaves);

  /* the wall, with the stage opening cut out */
  const wallShape = new THREE.Shape([V(-w / 2, 0), V(w / 2, 0), V(w / 2, eaves), V(-w / 2, eaves)]);
  wallShape.holes.push(new THREE.Path([V(-ow / 2, stageH), V(-ow / 2, top), V(ow / 2, top), V(ow / 2, stageH)]));
  add(new THREE.ShapeGeometry(wallShape), std(c.wall, 1), 0, 0, 0);
  const side = w / 2 - ow / 2 - frameW; // wall either side of the frame
  const trim = std(c.skirting, 0.8);
  for (const s of [-1, 1]) {
    const x = s * (w / 2 - side / 2);
    add(new THREE.PlaneGeometry(side, DADO - SKIRT_M), std(c.dado, 1), x, SKIRT_M + (DADO - SKIRT_M) / 2, 0.002);
    add(new THREE.BoxGeometry(side, 0.05, 0.03), trim, x, DADO, 0.015);
  }
  add(new THREE.BoxGeometry(w, SKIRT_M, 0.025), trim, 0, SKIRT_M / 2, 0.0125);

  /* the stage behind the opening: timber floor, dark walls and ceiling */
  const dark = std("#191210", 1);
  add(new THREE.BoxGeometry(ow, 0.04, depth), std("#5b3b21", 0.7), 0, stageH - 0.02, -depth / 2);
  add(new THREE.PlaneGeometry(ow, top - stageH), dark, 0, (stageH + top) / 2, -depth);
  for (const s of [-1, 1]) {
    const sideWall = add(new THREE.PlaneGeometry(depth, top - stageH), dark, (s * ow) / 2, (stageH + top) / 2, -depth / 2);
    sideWall.rotation.y = (-s * Math.PI) / 2;
  }
  const ceiling = add(new THREE.PlaneGeometry(ow, depth), dark, 0, top, -depth / 2);
  ceiling.rotation.x = Math.PI / 2;
  // the stage's outside, plastered, for views from behind or above the hall
  const outside = std(c.wall, 1);
  const shell = (geo: THREE.BufferGeometry, x: number, y: number, z: number, rx: number, ry: number) => {
    const m = add(geo, outside, x, y, z);
    m.rotation.set(rx, ry, 0);
  };
  shell(new THREE.PlaneGeometry(ow + 0.02, top - stageH + 0.02), 0, (stageH + top) / 2, -depth - 0.01, 0, Math.PI);
  for (const s of [-1, 1]) shell(new THREE.PlaneGeometry(depth, top - stageH + 0.02), s * (ow / 2 + 0.01), (stageH + top) / 2, -depth / 2, 0, (s * Math.PI) / 2);
  shell(new THREE.PlaneGeometry(ow + 0.02, depth), 0, top + 0.01, -depth / 2, -Math.PI / 2, 0);

  /* timber frame round the opening, and the ledge along the stage front */
  const frame = std("#9a5524", 0.65);
  const jambH = top + 0.15 - (stageH - 0.2);
  for (const s of [-1, 1]) add(new THREE.BoxGeometry(frameW, jambH, 0.36), frame, s * (ow / 2 + frameW / 2), stageH - 0.2 + jambH / 2, -0.12);
  add(new THREE.BoxGeometry(ow + 2 * frameW, 0.15, 0.36), frame, 0, top + 0.075, -0.12);
  add(new THREE.BoxGeometry(ow + 2 * frameW, 0.2, 0.2), frame, 0, stageH - 0.1, -0.04);

  /* red velvet curtains, slightly parted */
  const velvet = keep(
    new THREE.MeshPhysicalMaterial({ color: pc.curtain, roughness: 0.9, sheen: 1, sheenColor: new THREE.Color(pc.curtain).lerp(new THREE.Color("#ffffff"), 0.35), sheenRoughness: 0.45, side: THREE.DoubleSide }),
  );
  const gap = Math.min(0.35, ow * 0.08);
  const cw = (ow - gap) / 2 + 0.06;
  const ch = top - stageH - 0.03;
  for (const s of [-1, 1]) {
    const m = add(pleatGeometry(cw, ch, 0.16, 0.055, s > 0 ? 3 : 5), velvet, s * (gap / 2 + cw / 2 - 0.03), stageH + 0.03 + ch / 2, -0.34);
    m.castShadow = true;
  }

  /* a door either side, an exit sign over each, and the speakers high on the wall */
  const doorX = w * 0.367;
  const roomForDoors = doorX - 0.5 > ow / 2 + frameW + 0.15 && doorX + 0.5 < w / 2;
  const doorsFit = pc.stageDoors && roomForDoors;
  const exitTex = keep(
    signTexture((cx, W, H) => {
      cx.fillStyle = "#f3ecd6";
      cx.fillRect(0, 0, W, H);
      cx.fillStyle = "#8c1d1d";
      cx.font = `bold ${Math.round(H * 0.72)}px Arial, sans-serif`;
      cx.textAlign = "center";
      cx.textBaseline = "middle";
      cx.fillText("EXIT", W / 2, H / 2 + 2);
    }),
  );
  const greenTex = keep(
    signTexture((cx, W, H) => {
      cx.fillStyle = "#1f8f4a";
      cx.fillRect(0, 0, W, H);
      cx.fillStyle = "#ffffff";
      cx.fillRect(W * 0.12, H * 0.22, W * 0.16, H * 0.56); // door
      cx.beginPath(); // running figure, roughly
      cx.arc(W * 0.42, H * 0.28, H * 0.1, 0, Math.PI * 2);
      cx.fill();
      cx.fillRect(W * 0.39, H * 0.38, W * 0.06, H * 0.32);
      cx.beginPath(); // arrow
      cx.moveTo(W * 0.58, H * 0.4);
      cx.lineTo(W * 0.76, H * 0.4);
      cx.lineTo(W * 0.76, H * 0.25);
      cx.lineTo(W * 0.9, H * 0.5);
      cx.lineTo(W * 0.76, H * 0.75);
      cx.lineTo(W * 0.76, H * 0.6);
      cx.lineTo(W * 0.58, H * 0.6);
      cx.fill();
    }),
  );
  const slab = std("#cfae72", 0.6);
  const panel = std("#c09f63", 0.65);
  const arch = std("#f1e6c8", 0.7);
  const brass = keep(new THREE.MeshStandardMaterial({ color: "#b08d3c", metalness: 0.6, roughness: 0.35 }));
  const signFace = (tex: THREE.Texture) => [std("#d8d2c0", 0.6), std("#d8d2c0", 0.6), std("#d8d2c0", 0.6), std("#d8d2c0", 0.6), keep(new THREE.MeshBasicMaterial({ map: tex })), std("#d8d2c0", 0.6)];
  if (doorsFit) {
    for (const s of [-1, 1]) {
      const d = new THREE.Group();
      d.position.set(s * doorX, 0, 0);
      g.add(d);
      const dw = 0.82;
      const dh = 1.98;
      add(new THREE.BoxGeometry(dw, dh, 0.045), slab, 0, dh / 2, 0.022, d);
      for (const [px, py, pw, ph] of [
        [-0.19, 1.45, 0.28, 0.72],
        [0.19, 1.45, 0.28, 0.72],
        [-0.19, 0.5, 0.28, 0.66],
        [0.19, 0.5, 0.28, 0.66],
      ])
        add(new THREE.BoxGeometry(pw, ph, 0.012), panel, px, py, 0.05, d);
      const knob = add(new THREE.SphereGeometry(0.03, 12, 8), brass, -s * 0.32, 1.02, 0.07, d);
      knob.castShadow = true;
      for (const [ax, ay, aw, ah] of [
        [-(dw / 2 + 0.035), dh / 2 + 0.035, 0.07, dh + 0.07],
        [dw / 2 + 0.035, dh / 2 + 0.035, 0.07, dh + 0.07],
        [0, dh + 0.035, dw + 0.14, 0.07],
      ])
        add(new THREE.BoxGeometry(aw, ah, 0.03), arch, ax, ay, 0.015, d);
      const exit = new THREE.Mesh(keep(new THREE.BoxGeometry(0.42, 0.16, 0.07)), signFace(exitTex));
      exit.position.set(0, 2.4, 0.035);
      d.add(exit);
      const green = new THREE.Mesh(keep(new THREE.BoxGeometry(0.36, 0.13, 0.03)), signFace(greenTex));
      green.position.set(0, 2.17, 0.015);
      d.add(green);
    }
  }
  const box = std("#1b1b1b", 0.55);
  const grille = std("#2b2b2b", 0.9);
  for (const sx of pc.speakers && roomForDoors ? [-w * 0.453, w * 0.425] : []) {
    const sp = new THREE.Group();
    sp.position.set(sx, Math.min(2.5, eaves - 0.55), 0.22);
    sp.rotation.x = 0.14; // angled down at the room
    g.add(sp);
    const body = add(new THREE.BoxGeometry(0.42, 0.66, 0.3), box, 0, 0, 0, sp);
    body.castShadow = true;
    add(new THREE.PlaneGeometry(0.36, 0.58), grille, 0, 0, 0.151, sp);
    add(new THREE.BoxGeometry(0.06, 0.06, 0.12), box, 0, 0, -0.19, sp); // bracket
  }
  // light switch beside the frame
  add(new THREE.BoxGeometry(0.09, 0.09, 0.012), arch, ow / 2 + frameW + 0.28, 1.45, 0.006);
}

/**
 * A sash window set into the wall with its curtains. Local frame: the wall's face at z = 0, the room in +z, base at
 * the sill. The wall behind has an opening the size of windowOpening (made in buildHall), so the reveal has depth.
 */
function windowUnit(g: THREE.Group, kit: HallKit, w: number, h: number, k: Kit3D) {
  const { keep, std } = k;
  const c = kit.colours;
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(keep(geo), mat);
    m.position.set(x, y, z);
    m.receiveShadow = true;
    g.add(m);
    return m;
  };
  const o = windowOpening(w, h);
  const oh = o.y1 - o.y0;
  const reveal = 0.28;
  const plaster = std(c.wall, 1);
  const white = std("#f4f1e8", 0.55);

  /* reveal: the wall's thickness round the opening */
  for (const s of [-1, 1]) {
    const m = add(new THREE.PlaneGeometry(reveal, oh), plaster, (s * o.w) / 2, (o.y0 + o.y1) / 2, -reveal / 2);
    m.rotation.y = (-s * Math.PI) / 2;
  }
  const head = add(new THREE.PlaneGeometry(o.w, reveal), plaster, 0, o.y1, -reveal / 2);
  head.rotation.x = Math.PI / 2;
  add(new THREE.BoxGeometry(o.w + 0.12, 0.04, reveal + 0.07), white, 0, o.y0 - 0.02, -reveal / 2 + 0.035); // window board

  /* daylight outside, then the glass and the two sashes */
  const sky = keep(
    signTexture(
      (cx, W, H) => {
        const grad = cx.createLinearGradient(0, 0, 0, H);
        grad.addColorStop(0, "#f4f8fa");
        grad.addColorStop(0.6, "#e6efe9");
        grad.addColorStop(1, "#cfdcc8");
        cx.fillStyle = grad;
        cx.fillRect(0, 0, W, H);
      },
      32,
      64,
    ),
  );
  add(new THREE.PlaneGeometry(o.w, oh), keep(new THREE.MeshBasicMaterial({ map: sky })), 0, (o.y0 + o.y1) / 2, -reveal - 0.01);
  const glassZ = -reveal * 0.55;
  add(new THREE.PlaneGeometry(o.w, oh), keep(new THREE.MeshStandardMaterial({ color: "#dfeef3", roughness: 0.05, transparent: true, opacity: 0.25 })), 0, (o.y0 + o.y1) / 2, glassZ);
  const f = 0.055;
  for (const s of [-1, 1]) add(new THREE.BoxGeometry(f, oh, 0.07), white, s * (o.w / 2 - f / 2), (o.y0 + o.y1) / 2, glassZ);
  add(new THREE.BoxGeometry(o.w, f, 0.07), white, 0, o.y1 - f / 2, glassZ);
  add(new THREE.BoxGeometry(o.w, f * 1.4, 0.08), white, 0, o.y0 + f * 0.7, glassZ + 0.01);
  const mid = (o.y0 + o.y1) / 2;
  add(new THREE.BoxGeometry(o.w, f, 0.05), white, 0, mid + f / 2, glassZ - 0.025); // upper sash, outside
  add(new THREE.BoxGeometry(o.w, f, 0.05), white, 0, mid - f / 2, glassZ + 0.025); // lower sash, inside
  for (const y of [mid + oh / 4, mid - oh / 4]) add(new THREE.BoxGeometry(0.025, oh / 2 - f, 0.03), white, 0, y, glassZ); // glazing bar

  /* curtain rod and the two curtains */
  const rodY = Math.min(h, o.y1 + 0.13);
  const brass = keep(new THREE.MeshStandardMaterial({ color: "#a07a3a", metalness: 0.5, roughness: 0.4 }));
  const rod = add(new THREE.CylinderGeometry(0.014, 0.014, w + 0.06, 10), brass, 0, rodY, 0.1);
  rod.rotation.z = Math.PI / 2;
  for (const s of [-1, 1]) add(new THREE.SphereGeometry(0.03, 12, 8), brass, s * (w / 2 + 0.03), rodY, 0.1);
  const fabricTex = keep(fabricTexture(hallPieces(kit).windowCurtain));
  fabricTex.repeat.set(1.2, 2);
  const fabric = keep(new THREE.MeshStandardMaterial({ map: fabricTex, roughness: 1, side: THREE.DoubleSide }));
  const cw = (w - o.w) / 2 + 0.13;
  const bottom = o.y0 - 0.08;
  const ch = rodY - bottom;
  for (const s of [-1, 1]) {
    const m = add(pleatGeometry(cw, ch, 0.075, 0.028, s > 0 ? 7 : 11), fabric, s * (w / 2 - cw / 2), bottom + ch / 2, 0.075);
    m.castShadow = true;
  }
}

/** What else the photo shows on the walls and roof: strip lights, the noticeboard, a side doorway and a heater. */
function hallDressing(kit: HallKit, space: Space, walls: { left: THREE.Group; right: THREE.Group }, roofGroup: THREE.Group, k: Kit3D) {
  const { keep, std } = k;
  const W = space.widthCm / 100;
  const D = space.depthCm / 100;
  const H = space.heightCm / 100;
  const rise = roofRiseCm(kit, space) / 100;
  const bays = Math.max(1, Math.round(space.depthCm / kit.bayCm));
  const bay = D / bays;
  const pc = hallPieces(kit);
  const rightWindows = pc.windows === "right" || pc.windows === "both";

  // strip lights on both roof slopes, one per bay, a third of the way up
  const tubeMat = keep(new THREE.MeshStandardMaterial({ color: "#ffffff", emissive: "#fff6e0", emissiveIntensity: 1.6 }));
  const tubeGeo = keep(new THREE.BoxGeometry(0.07, 0.07, 1.2));
  const tubes = new THREE.InstancedMesh(tubeGeo, tubeMat, pc.stripLights ? bays * 2 : 0);
  const m = new THREE.Matrix4();
  let n = 0;
  for (let i = 0; i < (pc.stripLights ? bays : 0); i++) {
    for (const s of [-1, 1]) {
      const f = 0.33;
      m.makeTranslation(s * (W / 2) * (1 - f), H + rise * f - 0.08, -D / 2 + (i + 0.5) * bay);
      tubes.setMatrixAt(n++, m);
    }
  }
  roofGroup.add(tubes);

  // the bar of stage lamps hung in front of the stage, as in the photo
  if (pc.stage && pc.stageLights && D > 6 && W > 4) {
    const bar = new THREE.Group();
    bar.position.set(0, H + 0.15, -D / 2 + Math.min(2.2, D * 0.14));
    const metal = keep(new THREE.MeshStandardMaterial({ color: "#c9c4b4", metalness: 0.45, roughness: 0.45 }));
    const span = Math.min(2.8, W * 0.35);
    const pipe = new THREE.Mesh(keep(new THREE.CylinderGeometry(0.024, 0.024, span, 10)), metal);
    pipe.rotation.z = Math.PI / 2;
    bar.add(pipe);
    const canGeo = keep(new THREE.CylinderGeometry(0.075, 0.06, 0.22, 14));
    const lensMat = keep(new THREE.MeshStandardMaterial({ color: "#fff3cf", emissive: "#ffe9b0", emissiveIntensity: 0.9 }));
    const lensGeo = keep(new THREE.CircleGeometry(0.058, 16));
    const lamps = 8;
    for (let i = 0; i < lamps; i++) {
      const can = new THREE.Group();
      can.position.set(-span / 2 + ((i + 0.5) * span) / lamps, -0.13, 0);
      can.rotation.x = 0.6; // aimed down at the stage
      can.add(new THREE.Mesh(canGeo, metal));
      const lens = new THREE.Mesh(lensGeo, lensMat);
      lens.position.y = -0.111;
      lens.rotation.x = Math.PI / 2;
      can.add(lens);
      bar.add(can);
    }
    // hanging wires up to the roof
    const roofAt = (x: number) => H + rise * (1 - Math.abs(x) / (W / 2));
    for (const sx of [-span / 2 + 0.1, span / 2 - 0.1]) {
      const len = roofAt(sx) - (H + 0.15);
      const wire = new THREE.Mesh(keep(new THREE.CylinderGeometry(0.006, 0.006, len, 6)), metal);
      wire.position.set(sx, len / 2, 0);
      bar.add(wire);
    }
    roofGroup.add(bar);
  }

  // noticeboard near the front of the right wall, facing into the room; between the first two windows if it has any
  const boardZ = rightWindows ? D / 2 - bay : D / 2 - Math.min(2.4, D * 0.18);
  const boardFits = !rightWindows || bay - kit.window.widthCm / 100 > 2.1;
  if (pc.noticeBoard && boardFits && D > 4 && H > 2.6) {
    const board = new THREE.Group();
    board.position.set(W / 2 - 0.02, 1.75, boardZ);
    board.rotation.y = -Math.PI / 2;
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(keep(geo), mat);
      mesh.position.set(x, y, z);
      board.add(mesh);
    };
    add(new THREE.BoxGeometry(1.9, 1.2, 0.03), std("#8a5a2c", 0.8), 0, 0, 0);
    add(new THREE.BoxGeometry(1.8, 1.1, 0.02), std("#c8965a", 1), 0, 0, 0.01);
    const papers = ["#ffffff", "#f6f1e3", "#ffffff", "#fde2e2", "#ffffff", "#e8f1fb", "#ffffff", "#fff7d6"];
    papers.forEach((col, i) => {
      const px = -0.7 + (i % 4) * 0.45 + ((i * 37) % 7) * 0.012;
      const py = 0.25 - Math.floor(i / 4) * 0.5 + ((i * 53) % 5) * 0.02;
      add(new THREE.PlaneGeometry(0.28, 0.36), std(col, 0.9), px, py, 0.025);
    });
    walls.right.add(board);
  }

  // side doorway towards the back of the right wall (not where the right wall has windows)
  if (pc.sideDoor && !rightWindows && D > 6) {
    const door = new THREE.Group();
    door.position.set(W / 2 - 0.01, 0, -D / 2 + bay * 1.4);
    door.rotation.y = -Math.PI / 2;
    const recess = new THREE.Mesh(keep(new THREE.PlaneGeometry(1.05, 2.25)), std("#b38b47", 1));
    recess.position.set(0, 1.125, 0.005);
    door.add(recess);
    const frame = std(kit.colours.skirting, 0.8);
    for (const [fx, fw, fy, fh] of [
      [-0.56, 0.08, 1.15, 2.3],
      [0.56, 0.08, 1.15, 2.3],
      [0, 1.2, 2.3, 0.08],
    ]) {
      const f = new THREE.Mesh(keep(new THREE.BoxGeometry(fw, fh, 0.04)), frame);
      f.position.set(fx, fy, 0.02);
      door.add(f);
    }
    walls.right.add(door);
  }

  // heater under the first window on the left wall
  if (pc.heater) {
    const heater = new THREE.Mesh(keep(new THREE.BoxGeometry(0.12, 0.45, 0.9)), std("#4a3a2a", 0.6));
    heater.position.set(-W / 2 + 0.08, 0.3, D / 2 - bay * 0.5 - 0.9);
    walls.left.add(heater);
  }
}

/* ═════════ garden ═════════ */

function buildGarden(kit: GardenKit, space: Space, k: Kit3D): Omit<BuiltKit, "dispose"> {
  const { keep, std } = k;
  const group = new THREE.Group();
  const trusses = new THREE.Group(); // nothing overhead outdoors
  group.add(trusses);
  const c = kit.colours;
  const layout = gardenLayout(kit, space);
  const rx = layout.oval.rxCm / 100;
  const rz = layout.oval.rzCm / 100;
  const reach = Math.max(rx, rz) + (kit.bedCm + 900) / 100;

  /* sky: a gradient dome with a few clouds */
  const skyGeo = keep(new THREE.SphereGeometry(160, 32, 16));
  const top = new THREE.Color(c.skyTop);
  const horizon = new THREE.Color(c.skyHorizon);
  const pos = skyGeo.getAttribute("position");
  const cols: number[] = [];
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = Math.max(0, Math.min(1, pos.getY(i) / 90));
    tmp.copy(horizon).lerp(top, Math.pow(t, 0.6));
    cols.push(tmp.r, tmp.g, tmp.b);
  }
  skyGeo.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
  const sky = new THREE.Mesh(skyGeo, keep(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false })));
  sky.renderOrder = -1;
  group.add(sky);
  const rnd = lcg(11);
  const puffs = 7 * 6;
  const cloud = new THREE.InstancedMesh(keep(new THREE.SphereGeometry(1, 14, 10)), keep(new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.92, depthWrite: false })), puffs);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + rnd() * 0.5;
    const cx = Math.cos(a) * 110;
    const cz = Math.sin(a) * 110;
    const cy = 30 + rnd() * 25;
    for (let j = 0; j < 6; j++) {
      const r = 5 + rnd() * 6;
      m.compose(p.set(cx + (j - 2.5) * 6 + rnd() * 3, cy + rnd() * 3, cz + rnd() * 5), q, s.set(r * 1.6, r * 0.7, r));
      cloud.setMatrixAt(i * 6 + j, m);
    }
  }
  group.add(cloud);

  /* ground, then the lawn with mowing stripes */
  const ground = new THREE.Mesh(keep(new THREE.CircleGeometry(reach + 40, 64)), std(c.ground, 1));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.01;
  ground.receiveShadow = true;
  group.add(ground);
  const stripes = keep(stripeTexture(c.lawn, c.lawnStripe));
  stripes.repeat.set((2 * rx) / 3, 1);
  const lawn = new THREE.Mesh(keep(new THREE.CircleGeometry(1, 96)), keep(new THREE.MeshStandardMaterial({ map: stripes, roughness: 1 })));
  lawn.rotation.x = -Math.PI / 2;
  lawn.scale.set(rx, rz, 1);
  lawn.receiveShadow = true;
  group.add(lawn);

  /* the flower bed: a band of dark soil round the lawn */
  const segs = 160;
  const bedPts: number[] = [];
  const outer = (kit.bedCm + 25) / 100;
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const ex = rx * Math.cos(a);
    const ez = rz * Math.sin(a);
    const nx = Math.cos(a) / rx;
    const nz = Math.sin(a) / rz;
    const nn = Math.hypot(nx, nz);
    bedPts.push(ex, 0.004, -ez, ex + (nx / nn) * outer, 0.004, -(ez + (nz / nn) * outer));
  }
  const bedIdx: number[] = [];
  for (let i = 0; i < segs; i++) {
    const a0 = i * 2;
    bedIdx.push(a0, a0 + 2, a0 + 1, a0 + 1, a0 + 2, a0 + 3);
  }
  const bedGeo = keep(new THREE.BufferGeometry());
  bedGeo.setAttribute("position", new THREE.Float32BufferAttribute(bedPts, 3));
  bedGeo.setIndex(bedIdx);
  bedGeo.computeVertexNormals();
  if (bedGeo.getAttribute("normal").getY(0) < 0) bedGeo.index!.array.reverse();
  bedGeo.computeVertexNormals();
  const soil = new THREE.Mesh(bedGeo, std("#4a3526", 1));
  soil.receiveShadow = true;
  group.add(soil);

  /* paving stones */
  const stoneMesh = new THREE.InstancedMesh(keep(new THREE.BoxGeometry(1, 1, 1)), std("#ffffff", 0.95), layout.stones.length);
  const stoneCol = new THREE.Color(c.stone);
  layout.stones.forEach((st, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (-st.rotationDeg * Math.PI) / 180);
    m.compose(p.set(st.xCm / 100, 0.02, -st.zCm / 100), q, s.set(st.wCm / 100, 0.04, st.dCm / 100));
    stoneMesh.setMatrixAt(i, m);
    stoneMesh.setColorAt(i, tmp.copy(stoneCol).offsetHSL(0, 0, (rnd() - 0.5) * 0.08));
  });
  stoneMesh.receiveShadow = true;
  group.add(stoneMesh);

  /* plants, one instanced mesh per shape so a full garden is a handful of draw calls */
  const flowers = layout.plants.filter((pl) => pl.kind === "flower");
  const shrubs = layout.plants.filter((pl) => pl.kind === "shrub");
  const trees = layout.plants.filter((pl) => pl.kind === "tree");
  const blob = keep(new THREE.IcosahedronGeometry(0.5, 2));
  const mound = keep(new THREE.IcosahedronGeometry(0.5, 1));
  const petal = keep(new THREE.IcosahedronGeometry(0.5, 0));
  const leafMat = std("#ffffff", 0.95);
  const bloomMat = std("#ffffff", 0.7);
  const yAxis = new THREE.Vector3(0, 1, 0);
  const isLeaf = (col: string) => c.leaf.includes(col);

  // blooms are small dots on a green mound, as a bed of flowers looks from a few metres away
  const PER_CLUMP = 5;
  const PER_SHRUB = 16;
  const flowering = shrubs.filter((sh) => !isLeaf(sh.colour));
  const bloom = new THREE.InstancedMesh(petal, bloomMat, flowers.length * PER_CLUMP + flowering.length * PER_SHRUB);
  let b = 0;
  /** Scatter dots over the top of an ellipsoid at (x, cy, z) with half-sizes rx, ry. */
  const dots = (x: number, cy: number, z: number, rx: number, ry: number, n: number, size: number, colour: string, spread: number) => {
    for (let j = 0; j < n; j++) {
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(rnd()) * spread;
      const y = cy + ry * Math.sqrt(Math.max(0, 1 - r * r)) * 0.96;
      const ds = size * (0.8 + rnd() * 0.4);
      q.setFromAxisAngle(yAxis, rnd() * Math.PI);
      m.compose(p.set(x + Math.cos(a) * r * rx, y, z + Math.sin(a) * r * rx), q, s.set(ds, ds * 0.8, ds));
      bloom.setMatrixAt(b, m);
      bloom.setColorAt(b++, tmp.set(colour).offsetHSL(0, -0.04, (rnd() - 0.5) * 0.1));
    }
  };

  const base = new THREE.InstancedMesh(mound, leafMat, flowers.length);
  flowers.forEach((f, i) => {
    const w = f.wCm / 100;
    const h = f.hCm / 100;
    const x = f.xCm / 100;
    const z = -f.zCm / 100;
    const rx = w * 0.55;
    const ry = h * 0.4;
    const cy = h * 0.3;
    q.setFromAxisAngle(yAxis, rnd() * Math.PI);
    m.compose(p.set(x, cy, z), q, s.set(rx * 2, ry * 2, rx * 2 * (0.85 + rnd() * 0.3)));
    base.setMatrixAt(i, m);
    base.setColorAt(i, tmp.set(c.leaf[i % c.leaf.length]));
    dots(x, cy, z, rx, ry, PER_CLUMP, w * 0.3, f.colour, 0.7);
  });
  base.receiveShadow = true;
  group.add(base);

  // shrubs: two overlapping mounds of leaves; some covered in flowers like the azaleas in the photo
  const shrubMesh = new THREE.InstancedMesh(blob, leafMat, shrubs.length * 2);
  shrubs.forEach((sh, i) => {
    const w = sh.wCm / 100;
    const h = sh.hCm / 100;
    const x = sh.xCm / 100;
    const z = -sh.zCm / 100;
    const leaf = isLeaf(sh.colour) ? sh.colour : c.leaf[i % c.leaf.length];
    for (let j = 0; j < 2; j++) {
      const k = j === 0 ? 1 : 0.7;
      const ox = j === 0 ? 0 : (rnd() - 0.5) * w * 0.7;
      q.setFromAxisAngle(yAxis, rnd() * Math.PI);
      m.compose(p.set(x + ox, h * 0.46 * k, z + (j === 0 ? 0 : (rnd() - 0.5) * w * 0.4)), q, s.set(w * k, h * k, w * k * (0.85 + rnd() * 0.3)));
      shrubMesh.setMatrixAt(i * 2 + j, m);
      shrubMesh.setColorAt(i * 2 + j, tmp.set(leaf).offsetHSL(0, 0, j * 0.03));
    }
    if (!isLeaf(sh.colour)) dots(x, h * 0.46, z, w / 2, h / 2, PER_SHRUB, Math.min(0.2, w * 0.13), sh.colour, 0.92);
  });
  shrubMesh.castShadow = true;
  bloom.count = b;
  group.add(shrubMesh, bloom);

  const trunk = new THREE.InstancedMesh(keep(new THREE.CylinderGeometry(0.5, 0.65, 1, 8)), std(c.trunk, 1), trees.length);
  const crown = new THREE.InstancedMesh(blob, leafMat, trees.length * 3);
  trees.forEach((t, i) => {
    const h = t.hCm / 100;
    const w = t.wCm / 100;
    const th = h * 0.45;
    const tx = t.xCm / 100;
    const tz = -t.zCm / 100;
    m.compose(p.set(tx, th / 2, tz), q.identity(), s.set(0.32, th, 0.32));
    trunk.setMatrixAt(i, m);
    for (let j = 0; j < 3; j++) {
      const ox = (j - 1) * w * 0.28;
      const oy = th + (h - th) * (0.42 + (j === 1 ? 0.18 : 0));
      const size = w * (j === 1 ? 0.85 : 0.65);
      m.compose(p.set(tx + ox, oy, tz + (rnd() - 0.5) * w * 0.3), q.identity(), s.set(size, (h - th) * (j === 1 ? 0.9 : 0.7), size));
      crown.setMatrixAt(i * 3 + j, m);
      crown.setColorAt(i * 3 + j, tmp.set(t.colour).offsetHSL(0, 0, (j - 1) * 0.03));
    }
  });
  trunk.castShadow = crown.castShadow = true;
  group.add(trunk, crown);

  return { group, trusses, sides: [], eaves: Infinity };
}

/* ═════════ textures drawn in code ═════════ */

/** One floor-board texture tile covers this many metres: 16 boards of 8 cm. */
const BOARD_TILE_M = 1.28;
/** One roof-board tile: 16 boards of 10 cm. */
const PLANK_TILE_M = 1.6;

/** Small fixed-seed generator, so textures and clouds come out the same every time. */
function lcg(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

function canvas(n: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const cv = document.createElement("canvas");
  cv.width = cv.height = n;
  return [cv, cv.getContext("2d")!];
}

function finish(cv: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

function boardTexture(color: string): THREE.CanvasTexture {
  const n = 512;
  const [cv, g] = canvas(n);
  const hsl = { h: 0, s: 0, l: 0 };
  new THREE.Color(color).getHSL(hsl);
  const rnd = lcg(7);
  const bw = n / 16;
  for (let i = 0; i < 16; i++) {
    let y = -rnd() * n * 0.5;
    while (y < n) {
      const len = n * (0.35 + rnd() * 0.4);
      g.fillStyle = `#${new THREE.Color().setHSL(hsl.h, hsl.s, hsl.l + (rnd() - 0.5) * 0.07).getHexString()}`;
      g.fillRect(i * bw, y, bw, len);
      g.fillStyle = "rgba(60,35,10,0.28)";
      g.fillRect(i * bw, y + len - 1, bw, 1); // board end
      y += len;
    }
    g.fillStyle = "rgba(60,35,10,0.22)";
    g.fillRect(i * bw, 0, 1, n); // gap between boards
  }
  return finish(cv);
}

/** Boards running along the texture's u, a dark groove between each. */
function plankTexture(color: string): THREE.CanvasTexture {
  const n = 256;
  const [cv, g] = canvas(n);
  const hsl = { h: 0, s: 0, l: 0 };
  new THREE.Color(color).getHSL(hsl);
  const rnd = lcg(5);
  const bh = n / 16;
  for (let i = 0; i < 16; i++) {
    g.fillStyle = `#${new THREE.Color().setHSL(hsl.h, hsl.s, hsl.l + (rnd() - 0.5) * 0.06).getHexString()}`;
    g.fillRect(0, i * bh, n, bh);
    g.fillStyle = "rgba(30,12,4,0.45)";
    g.fillRect(0, i * bh, n, 1.5);
  }
  return finish(cv);
}

/** Two shades of grass in bands, like a mown lawn. */
function stripeTexture(a: string, b: string): THREE.CanvasTexture {
  const n = 128;
  const [cv, g] = canvas(n);
  g.fillStyle = a;
  g.fillRect(0, 0, n / 2, n);
  g.fillStyle = b;
  g.fillRect(n / 2, 0, n / 2, n);
  const rnd = lcg(3);
  for (let i = 0; i < 900; i++) {
    g.fillStyle = `rgba(${rnd() < 0.5 ? "20,60,10" : "150,200,90"},0.12)`;
    g.fillRect(rnd() * n, rnd() * n, 1, 2);
  }
  return finish(cv);
}

/** One carpet tile covers this many metres; one floor-tile repeat this many. */
const CARPET_TILE_M = 2.4;
const TILE_TILE_M = 1.2;

/** A hotel carpet: the base colour with a repeating medallion and scroll pattern in the accent colour. */
function carpetTexture(base: string, accent: string): THREE.CanvasTexture {
  const n = 512;
  const [cv, g] = canvas(n);
  g.fillStyle = base;
  g.fillRect(0, 0, n, n);
  const light = `#${new THREE.Color(base).offsetHSL(0, -0.05, 0.12).getHexString()}`;
  const ring = (x: number, y: number, r: number, col: string, w: number) => {
    g.strokeStyle = col;
    g.lineWidth = w;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.stroke();
  };
  // medallions at the centre and the corners (the corners join up across tiles)
  for (const [x, y] of [[n / 2, n / 2], [0, 0], [n, 0], [0, n], [n, n]]) {
    ring(x, y, n * 0.2, light, 10);
    ring(x, y, n * 0.12, accent, 6);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      g.fillStyle = i % 2 ? accent : light;
      g.beginPath();
      g.ellipse(x + Math.cos(a) * n * 0.16, y + Math.sin(a) * n * 0.16, n * 0.03, n * 0.012, a, 0, Math.PI * 2);
      g.fill();
    }
  }
  // scrolls between them
  g.strokeStyle = light;
  g.lineWidth = 5;
  for (const [x, y] of [[n / 2, 0], [0, n / 2], [n / 2, n], [n, n / 2]]) {
    g.beginPath();
    g.arc(x, y, n * 0.09, 0, Math.PI * 1.5);
    g.stroke();
  }
  const rnd = lcg(11);
  for (let i = 0; i < 2500; i++) {
    g.fillStyle = `rgba(${rnd() < 0.5 ? "0,0,0" : "255,255,255"},0.05)`;
    g.fillRect(rnd() * n, rnd() * n, 2, 2);
  }
  return finish(cv);
}

/** Square floor tiles with thin joints. */
function tileTexture(base: string, joint: string): THREE.CanvasTexture {
  const n = 256;
  const [cv, g] = canvas(n);
  const hsl = { h: 0, s: 0, l: 0 };
  new THREE.Color(base).getHSL(hsl);
  const rnd = lcg(13);
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
    g.fillStyle = `#${new THREE.Color().setHSL(hsl.h, hsl.s, hsl.l + (rnd() - 0.5) * 0.04).getHexString()}`;
    g.fillRect(i * n / 2, j * n / 2, n / 2, n / 2);
  }
  g.fillStyle = joint;
  g.globalAlpha = 0.5;
  g.fillRect(0, 0, n, 2);
  g.fillRect(0, n / 2, n, 2);
  g.fillRect(0, 0, 2, n);
  g.fillRect(n / 2, 0, 2, n);
  g.globalAlpha = 1;
  return finish(cv);
}

/** A coffered ceiling: deep beams in a grid about every 2.4 m, the recessed panels glowing softly. */
function cofferedCeiling(into: THREE.Group, W: number, D: number, H: number, c: HallKit["colours"], k: Kit3D) {
  const { keep } = k;
  const beam = keep(new THREE.MeshStandardMaterial({ color: c.skirting, roughness: 0.7 }));
  const glow = keep(new THREE.MeshStandardMaterial({ color: "#fff1d0", emissive: "#ffe6b0", emissiveIntensity: 0.6, roughness: 1 }));
  const depth = Math.min(0.35, H * 0.06);
  const nx = Math.max(2, Math.round(W / 2.4));
  const nz = Math.max(2, Math.round(D / 2.4));
  const bw = 0.28;
  const along = keep(new THREE.BoxGeometry(bw, depth, D));
  const across = keep(new THREE.BoxGeometry(W, depth, bw));
  for (let i = 1; i < nx; i++) {
    const m = new THREE.Mesh(along, beam);
    m.position.set(-W / 2 + (i * W) / nx, H - depth / 2, 0);
    into.add(m);
  }
  for (let j = 1; j < nz; j++) {
    const m = new THREE.Mesh(across, beam);
    m.position.set(0, H - depth / 2, -D / 2 + (j * D) / nz);
    into.add(m);
  }
  // a lit panel in the middle of every coffer
  const panel = keep(new THREE.PlaneGeometry((W / nx) * 0.55, (D / nz) * 0.55));
  const panels = new THREE.InstancedMesh(panel, glow, nx * nz);
  const m4 = new THREE.Matrix4();
  const rot = new THREE.Matrix4().makeRotationX(Math.PI / 2);
  let n = 0;
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    m4.makeTranslation(-W / 2 + ((i + 0.5) * W) / nx, H - 0.01, -D / 2 + ((j + 0.5) * D) / nz).multiply(rot);
    panels.setMatrixAt(n++, m4);
  }
  into.add(panels);
}

/** Crystal chandeliers in rows down the hall: a gold ring of glowing drops on a short chain. */
function chandeliers(into: THREE.Group, W: number, D: number, H: number, count: number, k: Kit3D) {
  if (count <= 0) return;
  const { keep } = k;
  const gold = keep(new THREE.MeshStandardMaterial({ color: "#c9a24a", metalness: 0.8, roughness: 0.3 }));
  const crystal = keep(new THREE.MeshStandardMaterial({ color: "#fff8e6", emissive: "#ffe9b8", emissiveIntensity: 1.4, roughness: 0.2 }));
  const ringGeo = keep(new THREE.TorusGeometry(0.45, 0.03, 8, 32));
  const dropGeo = keep(new THREE.SphereGeometry(0.06, 10, 8));
  const chainGeo = keep(new THREE.CylinderGeometry(0.012, 0.012, 0.6, 6));
  const rows = count > 4 && W > 10 ? 2 : 1;
  const perRow = Math.ceil(count / rows);
  let placed = 0;
  for (let r = 0; r < rows; r++) {
    for (let i = 0; i < perRow && placed < count; i++, placed++) {
      const g = new THREE.Group();
      const x = rows === 1 ? 0 : (r === 0 ? -1 : 1) * W * 0.22;
      g.position.set(x, H - 0.9, -D / 2 + ((i + 0.5) * D) / perRow);
      const ring = new THREE.Mesh(ringGeo, gold);
      ring.rotation.x = Math.PI / 2;
      g.add(ring);
      const chain = new THREE.Mesh(chainGeo, gold);
      chain.position.y = 0.6;
      g.add(chain);
      for (let d = 0; d < 12; d++) {
        const a = (d / 12) * Math.PI * 2;
        const drop = new THREE.Mesh(dropGeo, crystal);
        drop.position.set(Math.cos(a) * 0.45, -0.08 - (d % 2) * 0.1, Math.sin(a) * 0.45);
        g.add(drop);
      }
      const heart = new THREE.Mesh(dropGeo, crystal);
      heart.scale.setScalar(2.2);
      heart.position.y = -0.25;
      g.add(heart);
      into.add(g);
    }
  }
}
