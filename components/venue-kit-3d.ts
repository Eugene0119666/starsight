import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { loadModel } from "@/lib/glb";
import { courtLines, gardenLayout, kitParts, roofRiseCm, type GardenKit, type HallKit, type KitPart, type VenueKit } from "@/lib/venue-kit";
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

  /* floor: boards along the hall, then the court lines at their real size */
  const boards = keep(boardTexture(c.floor));
  boards.repeat.set(W / BOARD_TILE_M, D / BOARD_TILE_M);
  const floor = new THREE.Mesh(keep(new THREE.PlaneGeometry(W, D)), keep(new THREE.MeshStandardMaterial({ map: boards, roughness: 0.5 })));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);
  const lineMat = std(c.line, 0.7);
  for (const l of courtLines(space)) {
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
  // the windows are set into the left wall, so it gets an opening behind each one (see windowUnit)
  const parts = kitParts(kit, space);
  const openings = kit.elements.window.photoUrl || kit.elements.window.modelUrl
    ? []
    : parts
        .filter((p) => p.element === "window")
        .map((p) => {
          const o = windowOpening(p.widthCm / 100, p.heightCm / 100);
          // the left wall's own x runs towards the back of the hall, which is the part's zCm
          return { x: p.zCm / 100, w: o.w, y0: p.yCm / 100 + o.y0, y1: p.yCm / 100 + o.y1 };
        });
  const left = wall(D, openings);
  left.position.x = -W / 2;
  left.rotation.y = Math.PI / 2;
  const right = wall(D);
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
  const roof = keep(new THREE.MeshStandardMaterial({ map: planks, roughness: 0.85, emissive: c.roof, emissiveIntensity: 0.22 }));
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
    (part.element === "truss" ? trusses : part.element === "window" ? onLeft : onBack).add(holder);
    const url = kit.elements[part.element].modelUrl;
    if (url) swapInModel(url, part, holder, stand, k);
  }

  hallDressing(kit, space, { left: onLeft, right: onRight }, trusses, k);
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
  const pine = keep(boardTexture("#b9773a"));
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

  stageEnd(g, kit, w, eaves, k);
  box(std(c.timber, 0.8), w, 0.12, 0.08, 0, eaves, 0.04); // beam where the wall meets the gable
  return g;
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
function fabricTexture(): THREE.CanvasTexture {
  const n = 256;
  const [cv, g] = canvas(n);
  g.fillStyle = "#6a4523";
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
    new THREE.MeshPhysicalMaterial({ color: "#6e1016", roughness: 0.9, sheen: 1, sheenColor: new THREE.Color("#d0464c"), sheenRoughness: 0.45, side: THREE.DoubleSide }),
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
  const doorsFit = doorX - 0.5 > ow / 2 + frameW + 0.15 && doorX + 0.5 < w / 2;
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
  for (const sx of doorsFit ? [-w * 0.453, w * 0.425] : []) {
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
  const fabricTex = keep(fabricTexture());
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

  // strip lights on both roof slopes, one per bay, a third of the way up
  const tubeMat = keep(new THREE.MeshStandardMaterial({ color: "#ffffff", emissive: "#fff6e0", emissiveIntensity: 1.6 }));
  const tubeGeo = keep(new THREE.BoxGeometry(0.07, 0.07, 1.2));
  const tubes = new THREE.InstancedMesh(tubeGeo, tubeMat, bays * 2);
  const m = new THREE.Matrix4();
  let n = 0;
  for (let i = 0; i < bays; i++) {
    for (const s of [-1, 1]) {
      const f = 0.33;
      m.makeTranslation(s * (W / 2) * (1 - f), H + rise * f - 0.08, -D / 2 + (i + 0.5) * bay);
      tubes.setMatrixAt(n++, m);
    }
  }
  roofGroup.add(tubes);

  // the bar of stage lamps hung in front of the stage, as in the photo
  if (D > 6 && W > 4) {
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

  // noticeboard near the front of the right wall, facing into the room
  if (D > 4 && H > 2.6) {
    const board = new THREE.Group();
    board.position.set(W / 2 - 0.02, 1.75, D / 2 - Math.min(2.4, D * 0.18));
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

  // side doorway towards the back of the right wall
  if (D > 6) {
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
  const heater = new THREE.Mesh(keep(new THREE.BoxGeometry(0.12, 0.45, 0.9)), std("#4a3a2a", 0.6));
  heater.position.set(-W / 2 + 0.08, 0.3, D / 2 - bay * 0.5 - 0.9);
  walls.left.add(heater);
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
  const reach = Math.max(rx, rz) + (kit.bedCm + 1700) / 100;
  const rnd = lcg(11);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const tmp = new THREE.Color();
  const yAxis = new THREE.Vector3(0, 1, 0);
  /** Layout (cm, z towards the back) to three.js (m, z towards the guests). */
  const X = (cm: number) => cm / 100;
  const Z = (cm: number) => -cm / 100;

  /* sky: a gradient dome with big cumulus clouds, white on top and grey underneath */
  const skyGeo = keep(new THREE.SphereGeometry(160, 32, 16));
  const top = new THREE.Color(c.skyTop);
  const horizon = new THREE.Color(c.skyHorizon);
  const pos = skyGeo.getAttribute("position");
  const cols: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    const t = Math.max(0, Math.min(1, pos.getY(i) / 70));
    tmp.copy(horizon).lerp(top, Math.pow(t, 0.45));
    cols.push(tmp.r, tmp.g, tmp.b);
  }
  skyGeo.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
  const sky = new THREE.Mesh(skyGeo, keep(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false, fog: false })));
  sky.renderOrder = -2;
  group.add(sky);
  const CLOUDS = 11;
  const PUFFS = 14;
  const cloudMat = keep(new THREE.MeshBasicMaterial({ color: "#ffffff", depthWrite: false, fog: false }));
  const cloud = new THREE.InstancedMesh(keep(new THREE.IcosahedronGeometry(1, 2)), cloudMat, CLOUDS * PUFFS);
  cloud.renderOrder = -1;
  for (let i = 0; i < CLOUDS; i++) {
    // most clouds over the back half, where the camera usually looks
    const a = -Math.PI * 0.05 - (i / CLOUDS) * Math.PI * 1.1 + (rnd() - 0.5) * 0.3;
    const dist = 105 + rnd() * 20;
    const cx = Math.cos(a) * dist;
    const cz = Math.sin(a) * dist;
    const cy = 24 + rnd() * 26;
    const size = 6 + rnd() * 6;
    for (let j = 0; j < PUFFS; j++) {
      const t = j / (PUFFS - 1);
      const r = size * (0.45 + Math.sin(t * Math.PI) * 0.65) * (0.7 + rnd() * 0.5);
      const ox = (t - 0.5) * size * 4.2;
      const oy = Math.sin(t * Math.PI) * size * 0.55 + rnd() * size * 0.5;
      // along the cloud's length, sideways to the camera
      m.compose(p.set(cx - Math.sin(a) * ox, cy + oy, cz + Math.cos(a) * ox), q.identity(), s.set(r * 1.3, r * 0.85, r));
      cloud.setMatrixAt(i * PUFFS + j, m);
      cloud.setColorAt(i * PUFFS + j, tmp.set(oy < size * 0.35 ? "#dfe5ec" : "#ffffff"));
    }
  }
  group.add(cloud);

  /* ground beyond the beds, then the lawn */
  const groundTex = keep(grassTexture(c.ground, 0.06));
  groundTex.repeat.set(reach / 1.5, reach / 1.5);
  const ground = new THREE.Mesh(keep(new THREE.CircleGeometry(reach + 40, 64)), keep(new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1 })));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.01;
  ground.receiveShadow = true;
  group.add(ground);
  const lawnTex = keep(grassTexture(c.lawn, 0.035));
  lawnTex.repeat.set(rx, rz);
  const lawn = new THREE.Mesh(keep(new THREE.CircleGeometry(1, 128)), keep(new THREE.MeshStandardMaterial({ map: lawnTex, roughness: 0.95 })));
  lawn.rotation.x = -Math.PI / 2;
  lawn.scale.set(rx, rz, 1);
  lawn.receiveShadow = true;
  group.add(lawn);

  /* soil under the beds, and the ground the path's joints show */
  const strip = (inner: [number, number][], outer: [number, number][], y: number) => {
    const pts: number[] = [];
    const idx: number[] = [];
    inner.forEach(([x, z], i) => pts.push(X(x), y, Z(z), X(outer[i][0]), y, Z(outer[i][1])));
    for (let i = 0; i < inner.length - 1; i++) {
      const a0 = i * 2;
      idx.push(a0, a0 + 1, a0 + 2, a0 + 1, a0 + 3, a0 + 2);
    }
    const geo = keep(new THREE.BufferGeometry());
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    if (geo.getAttribute("normal").getY(0) < 0) {
      geo.setIndex(idx.map((_, i) => idx[i - (i % 3) + 2 - (i % 3)]));
      geo.computeVertexNormals();
    }
    return geo;
  };
  const soil = new THREE.Mesh(strip(layout.bed.inner, layout.bed.outer, 0.004), std(c.soil, 1));
  soil.receiveShadow = true;
  const joints = new THREE.Mesh(strip(layout.path.inner, layout.path.outer, 0.008), std(c.joint, 1));
  joints.receiveShadow = true;
  group.add(soil, joints);

  /* flagstones */
  const stoneTex = keep(speckleTexture());
  const stoneMesh = new THREE.InstancedMesh(keep(new THREE.BoxGeometry(1, 1, 1)), keep(new THREE.MeshStandardMaterial({ map: stoneTex, roughness: 0.92 })), layout.stones.length);
  layout.stones.forEach((st, i) => {
    e.set((rnd() - 0.5) * 0.012, (st.rotationDeg * Math.PI) / 180, (rnd() - 0.5) * 0.012);
    m.compose(p.set(X(st.xCm), 0.03, Z(st.zCm)), q.setFromEuler(e), s.set(st.wCm / 100, 0.05, st.dCm / 100));
    stoneMesh.setMatrixAt(i, m);
    stoneMesh.setColorAt(i, tmp.set(c.stone[Math.floor(rnd() * c.stone.length)]).offsetHSL(0, 0, (rnd() - 0.5) * 0.05));
  });
  stoneMesh.receiveShadow = true;
  group.add(stoneMesh);

  /* plants: one instanced mesh per shape, so the whole garden is a handful of draw calls */
  const lump = keep(lumpyGeometry(new THREE.IcosahedronGeometry(0.5, 2), 0.075, 3.1, 7));
  const truss = keep(lumpyGeometry(new THREE.DodecahedronGeometry(0.5, 0), 0.05, 6, 3));
  const spikeGeo = keep(lumpyGeometry(new THREE.CylinderGeometry(0.12, 0.5, 1, 8, 8).translate(0, 0.5, 0), 0.07, 9, 5));
  const coneGeo = keep(lumpyGeometry(new THREE.ConeGeometry(0.5, 1, 12, 10).translate(0, 0.5, 0), 0.06, 4.5, 9));
  const hedgeGeo = keep(lumpyGeometry(new THREE.BoxGeometry(1, 1, 1, 8, 6, 6).translate(0, 0.5, 0), 0.025, 7, 13));
  const leafMat = keep(new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.92, vertexColors: true }));
  const bloomMat = keep(new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.62, vertexColors: true }));
  const by = (kind: string) => layout.plants.filter((pl) => pl.kind === kind);
  const flowers = by("flower");
  const spikes = by("spike");
  const foliage = by("foliage");
  const shrubs = by("shrub");
  const hedges = by("hedge");
  const trees = by("tree");
  const conifers = by("conifer");
  const maples = by("maple");

  /** Instanced mesh that grows as instances are added; trimmed to what was used when done. */
  const batch = (geo: THREE.BufferGeometry, mat: THREE.Material, max: number, shadow: boolean) => {
    const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, max));
    let n = 0;
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    return {
      add: (x: number, y: number, z: number, sx: number, sy: number, sz: number, turn: number, colour: THREE.Color) => {
        if (n >= max) return;
        m.compose(p.set(x, y, z), q.setFromAxisAngle(yAxis, turn), s.set(sx, sy, sz));
        mesh.setMatrixAt(n, m);
        mesh.setColorAt(n++, colour);
      },
      done: () => {
        mesh.count = n;
      },
    };
  };
  const bloomCount = (w: number, h: number) => Math.round(Math.min(56, Math.max(10, w * h * 52 + w * 18)));
  const mounds = batch(lump, leafMat, flowers.length + foliage.length + spikes.length + shrubs.length * 4 + trees.length * 7 + maples.length * 16, true);
  const blooms = batch(truss, bloomMat, flowers.reduce((n, f) => n + bloomCount(f.wCm / 100, f.hCm / 100), 0) + shrubs.length * 80, false);
  const spikeMesh = batch(spikeGeo, bloomMat, spikes.length * 6, false);
  const cones = batch(coneGeo, leafMat, conifers.length * 3, true);
  const hedgeMesh = batch(hedgeGeo, leafMat, hedges.length, true);
  const trunks = batch(keep(new THREE.CylinderGeometry(0.5, 0.7, 1, 7).translate(0, 0.5, 0)), std(c.trunk, 1), trees.length + conifers.length + maples.length * 3, true);

  /** Blooms over the top of a mound centred at (x, cy, z) with half-sizes hx, hy, hz. */
  const cover = (x: number, cy: number, z: number, hx: number, hy: number, hz: number, n: number, size: number, colour: string) => {
    for (let j = 0; j < n; j++) {
      // even spread over the upper part of the mound (golden-angle spiral), jittered
      const t = (j + 0.5) / n;
      const yN = 1 - t * 1.15;
      const r = Math.sqrt(Math.max(0, 1 - yN * yN));
      const a = j * 2.39996 + rnd() * 0.6;
      const k = 0.94 + rnd() * 0.06;
      const ds = size * (0.75 + rnd() * 0.5);
      tmp.set(colour).offsetHSL((rnd() - 0.5) * 0.02, -0.03 + rnd() * 0.06, (rnd() - 0.5) * 0.12);
      blooms.add(x + Math.cos(a) * r * hx * k, cy + yN * hy * k, z + Math.sin(a) * r * hz * k, ds, ds * 0.8, ds, rnd() * Math.PI, tmp);
    }
  };

  for (const f of flowers) {
    const w = f.wCm / 100;
    const h = f.hCm / 100;
    const d = f.dCm / 100;
    const x = X(f.xCm);
    const z = Z(f.zCm);
    const cy = h * 0.42;
    // the mound under the blooms: the bloom colour in shade, so gaps between blooms read as shadow, not holes
    tmp.set(f.colour).multiplyScalar(0.58).lerp(new THREE.Color(f.leaf), 0.18);
    mounds.add(x, cy, z, w, h * 0.92, d, (f.rotationDeg * Math.PI) / 180, tmp);
    cover(x, cy, z, w / 2, h * 0.46, d / 2, bloomCount(w, h), Math.max(0.11, Math.min(0.3, w * 0.27)), f.colour);
  }
  for (const f of foliage) {
    const w = f.wCm / 100;
    const h = f.hCm / 100;
    mounds.add(X(f.xCm), h * 0.4, Z(f.zCm), w, h * 0.9, f.dCm / 100, (f.rotationDeg * Math.PI) / 180, tmp.set(f.colour));
  }
  for (const f of spikes) {
    const w = f.wCm / 100;
    const h = f.hCm / 100;
    const x = X(f.xCm);
    const z = Z(f.zCm);
    mounds.add(x, h * 0.12, z, w, h * 0.3, w, rnd() * Math.PI, tmp.set(f.leaf));
    const n = 4 + Math.floor(rnd() * 3);
    for (let j = 0; j < n; j++) {
      const a = rnd() * Math.PI * 2;
      const r = rnd() * w * 0.32;
      const sh = h * (0.6 + rnd() * 0.4);
      tmp.set(f.colour).offsetHSL((rnd() - 0.5) * 0.03, 0, (rnd() - 0.5) * 0.1);
      spikeMesh.add(x + Math.cos(a) * r, h * 0.18, z + Math.sin(a) * r, 0.17 + rnd() * 0.06, sh * 0.82, 0.17 + rnd() * 0.06, rnd() * Math.PI, tmp);
    }
  }
  for (const sh of shrubs) {
    const w = sh.wCm / 100;
    const h = sh.hCm / 100;
    const x = X(sh.xCm);
    const z = Z(sh.zCm);
    const flowering = sh.colour !== sh.leaf;
    tmp.set(sh.leaf);
    if (flowering) tmp.set(sh.colour).multiplyScalar(0.55).lerp(new THREE.Color(sh.leaf), 0.25);
    const base = tmp.clone();
    // a broad dome of three or four overlapping mounds
    const parts = 3 + Math.floor(rnd() * 2);
    for (let j = 0; j < parts; j++) {
      const main = j === 0;
      const k = main ? 1 : 0.6 + rnd() * 0.15;
      const a = rnd() * Math.PI * 2;
      const off = main ? 0 : w * 0.3;
      mounds.add(x + Math.cos(a) * off, h * 0.48 * k, z + Math.sin(a) * off * 0.6, w * k, h * k, w * k * 0.9, rnd() * Math.PI, base.clone().offsetHSL(0, 0, (rnd() - 0.5) * 0.04));
    }
    if (flowering) cover(x, h * 0.48, z, w * 0.52, h * 0.5, w * 0.47, Math.round(Math.min(80, 34 + w * 22)), Math.min(0.34, w * 0.14), sh.colour);
  }
  for (const hd of hedges) {
    tmp.set(hd.colour).offsetHSL(0, 0, (rnd() - 0.5) * 0.03);
    hedgeMesh.add(X(hd.xCm), 0, Z(hd.zCm), hd.wCm / 100, hd.hCm / 100, hd.dCm / 100, (hd.rotationDeg * Math.PI) / 180, tmp);
  }
  for (const t of trees) {
    const h = t.hCm / 100;
    const w = t.wCm / 100;
    const x = X(t.xCm);
    const z = Z(t.zCm);
    const th = h * 0.42;
    trunks.add(x, 0, z, Math.max(0.22, h * 0.035), th + 0.4, Math.max(0.22, h * 0.035), 0, tmp.set("#ffffff"));
    // an irregular crown: one big mass and smaller ones round and above it
    const crownH = h - th;
    const n = 6 + Math.floor(rnd() * 2);
    for (let j = 0; j < n; j++) {
      const main = j === 0;
      const a = rnd() * Math.PI * 2;
      const r = main ? 0 : w * (0.22 + rnd() * 0.16);
      const size = main ? w * 0.8 : w * (0.42 + rnd() * 0.16);
      const y = th + crownH * (main ? 0.48 : 0.3 + rnd() * 0.5);
      tmp.set(t.colour).offsetHSL((rnd() - 0.5) * 0.02, 0, (rnd() - 0.5) * 0.07);
      mounds.add(x + Math.cos(a) * r, y, z + Math.sin(a) * r, size, crownH * (main ? 0.85 : 0.5), size * 0.95, rnd() * Math.PI, tmp);
    }
  }
  for (const t of conifers) {
    const h = t.hCm / 100;
    const w = t.wCm / 100;
    const x = X(t.xCm);
    const z = Z(t.zCm);
    trunks.add(x, 0, z, 0.24, h * 0.2, 0.24, 0, tmp.set("#ffffff"));
    for (let j = 0; j < 3; j++) {
      const k = 1 - j * 0.24;
      tmp.set(t.colour).offsetHSL(0, 0, j * 0.025 + (rnd() - 0.5) * 0.03);
      cones.add(x, h * (0.1 + j * 0.2), z, w * k, h * (0.9 - j * 0.2), w * k, rnd() * Math.PI, tmp);
    }
  }
  for (const t of maples) {
    // a Japanese maple: two or three leaning trunks and wide, flat tiers of leaves, deep red
    const h = t.hCm / 100;
    const w = t.wCm / 100;
    const x = X(t.xCm);
    const z = Z(t.zCm);
    for (let j = 0; j < 3; j++) trunks.add(x + (j - 1) * 0.25, 0, z + (rnd() - 0.5) * 0.3, 0.16, h * 0.55, 0.16, 0, tmp.set("#ffffff"));
    const tiers = [
      { y: 0.38, r: 0.5, n: 6 },
      { y: 0.6, r: 0.42, n: 5 },
      { y: 0.8, r: 0.3, n: 4 },
    ];
    for (const tier of tiers) {
      for (let j = 0; j < tier.n; j++) {
        const a = (j / tier.n) * Math.PI * 2 + rnd() * 0.5;
        const r = w * tier.r * (0.55 + rnd() * 0.4);
        const size = w * (0.34 + rnd() * 0.12);
        tmp.set(t.colour).offsetHSL((rnd() - 0.5) * 0.03, 0, (rnd() - 0.5) * 0.08);
        mounds.add(x + Math.cos(a) * r, h * tier.y, z + Math.sin(a) * r * 0.8, size, h * 0.2, size, rnd() * Math.PI, tmp);
      }
    }
  }
  for (const b of [mounds, blooms, spikeMesh, cones, hedgeMesh, trunks]) b.done();

  return { group, trusses, sides: [], eaves: Infinity };
}

/**
 * Pushes each vertex in or out along its direction from the centre by smooth 3D noise (a few sine waves), so a
 * shape reads as a mass of leaves or flowers, and darkens the hollows through vertex colours.
 */
function lumpyGeometry(geo: THREE.BufferGeometry, amount: number, freq: number, seed: number): THREE.BufferGeometry {
  // weld the corners first, so the pushed-out surface stays closed and shades smoothly
  const g = mergeVertices(geo.deleteAttribute("normal").deleteAttribute("uv"));
  geo.dispose();
  const pos = g.getAttribute("position");
  const cols: number[] = [];
  const v = new THREE.Vector3();
  const centre = new THREE.Vector3();
  g.computeBoundingBox();
  g.boundingBox!.getCenter(centre);
  const noise = (x: number, y: number, z: number) =>
    (Math.sin(x * freq + seed) * Math.cos(y * freq * 1.3 + seed * 2) + Math.sin(z * freq * 0.9 - seed) * Math.cos(x * freq * 1.7 + y * freq * 0.6) + Math.sin((x + y + z) * freq * 2.1 + seed * 3) * 0.5) / 2.5;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n = noise(v.x, v.y, v.z);
    const dir = v.clone().sub(centre);
    if (dir.lengthSq() > 1e-8) dir.normalize();
    v.addScaledVector(dir, n * amount);
    pos.setXYZ(i, v.x, v.y, v.z);
    const shade = 0.78 + 0.22 * (n * 0.5 + 0.5);
    cols.push(shade, shade, shade);
  }
  g.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
  g.computeVertexNormals();
  return g;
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

/** Grass seen from standing height: an even green with fine light and dark blades and a few soft patches. */
function grassTexture(color: string, patchiness: number): THREE.CanvasTexture {
  const n = 256;
  const [cv, g] = canvas(n);
  g.fillStyle = color;
  g.fillRect(0, 0, n, n);
  const rnd = lcg(3);
  const base = new THREE.Color(color);
  for (let i = 0; i < 6; i++) {
    const r = n * (0.25 + rnd() * 0.25);
    const x = rnd() * n;
    const y = rnd() * n;
    const shade = base.clone().offsetHSL(0, 0, (rnd() - 0.5) * patchiness);
    for (const [dx, dy] of [[0, 0], [n, 0], [-n, 0], [0, n], [0, -n]]) {
      const grad = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
      grad.addColorStop(0, `#${shade.getHexString()}`);
      grad.addColorStop(1, `#${shade.getHexString()}00`);
      g.fillStyle = grad;
      g.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
    }
  }
  for (let i = 0; i < 7000; i++) {
    g.fillStyle = `rgba(${rnd() < 0.5 ? "18,50,8" : "170,215,100"},${0.05 + rnd() * 0.07})`;
    g.fillRect(rnd() * n, rnd() * n, 1, 1 + rnd() * 2);
  }
  return finish(cv);
}

/** Fine grain and a few darker flecks for stone; the stone colour comes from each instance. */
function speckleTexture(): THREE.CanvasTexture {
  const n = 128;
  const [cv, g] = canvas(n);
  g.fillStyle = "#f2f2f2";
  g.fillRect(0, 0, n, n);
  const rnd = lcg(9);
  for (let i = 0; i < 2600; i++) {
    const v = rnd() < 0.5 ? 255 : 120 + Math.floor(rnd() * 60);
    g.fillStyle = `rgba(${v},${v},${v},${0.1 + rnd() * 0.2})`;
    g.fillRect(rnd() * n, rnd() * n, 1 + rnd() * 1.5, 1 + rnd() * 1.5);
  }
  return finish(cv);
}
