import * as THREE from "three";
import { loadModel } from "@/lib/glb";
import { courtLines, kitParts, roofRiseCm, type KitPart, type VenueKit } from "@/lib/venue-kit";
import type { Space } from "@/lib/types";

/**
 * Draws a venue kit (lib/venue-kit) in three.js, 1 unit = 1 m, same axes as ItemScene: the back of the room is at −z.
 *
 * The floor, walls and roof are plain geometry at the measured size. Walls and roof are single-sided and face
 * inwards, so from outside you look straight into the hall and from inside you stand in a closed room. The
 * elements (stage end, windows, trusses) are Hi3D models, each sized to its place; an element without a model, or
 * whose file fails to load, shows a simple stand-in.
 */

export interface BuiltKit {
  group: THREE.Group;
  /** Roof trusses: ItemScene hides them while the camera is above the walls, so the overview is not blocked. */
  trusses: THREE.Group;
  /** Top of the walls, metres. */
  eaves: number;
  dispose: () => void;
}

type Owned = THREE.BufferGeometry | THREE.Material | THREE.Texture;

export function buildKit(kit: VenueKit, space: Space, invalidate: () => void): BuiltKit {
  const W = space.widthCm / 100;
  const D = space.depthCm / 100;
  const H = space.heightCm / 100;
  const rise = roofRiseCm(kit, space) / 100;
  const group = new THREE.Group();
  const trusses = new THREE.Group();
  group.add(trusses);
  const owned: Owned[] = [];
  let disposed = false;
  const keep = <T extends Owned>(x: T) => (owned.push(x), x);
  const std = (color: string, roughness = 0.9) => keep(new THREE.MeshStandardMaterial({ color, roughness }));
  const c = kit.colours;

  /* floor: boards along the hall, then the court lines at their real size */
  const boards = keep(boardTexture(c.floor));
  boards.repeat.set(W / BOARD_TILE_M, D / BOARD_TILE_M);
  const floor = new THREE.Mesh(keep(new THREE.PlaneGeometry(W, D)), keep(new THREE.MeshStandardMaterial({ map: boards, roughness: 0.55 })));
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
  const DADO = Math.min(0.95, H * 0.3);
  const SKIRT = 0.14;
  const wall = (len: number) => {
    const g = new THREE.Group();
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, y: number, z = 0) => {
      const m = new THREE.Mesh(keep(geo), mat);
      m.position.set(0, y, z);
      m.receiveShadow = true;
      g.add(m);
    };
    add(new THREE.PlaneGeometry(len, H - DADO), wallMat, DADO + (H - DADO) / 2);
    add(new THREE.PlaneGeometry(len, DADO - SKIRT), dadoMat, SKIRT + (DADO - SKIRT) / 2);
    add(new THREE.BoxGeometry(len, 0.05, 0.03), skirtMat, DADO, 0.015); // dado rail
    add(new THREE.BoxGeometry(len, SKIRT, 0.025), skirtMat, SKIRT / 2, 0.0125);
    return g;
  };
  const left = wall(D);
  left.position.x = -W / 2;
  left.rotation.y = Math.PI / 2;
  const right = wall(D);
  right.position.x = W / 2;
  right.rotation.y = -Math.PI / 2;
  const front = wall(W);
  front.position.z = D / 2;
  front.rotation.y = Math.PI;
  group.add(left, right, front);

  /* roof: two slopes and the front gable, facing inwards only */
  // the underside of a roof gets its light bounced off the floor, which the scene's lights do not do: glow a little instead
  const roof = keep(new THREE.MeshStandardMaterial({ color: c.roof, roughness: 0.9, emissive: c.roof, emissiveIntensity: 0.28 }));
  const tri = (pts: number[], mat: THREE.Material) => {
    const geo = keep(new THREE.BufferGeometry());
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    geo.computeVertexNormals();
    group.add(new THREE.Mesh(geo, mat));
  };
  const x = W / 2;
  const z = D / 2;
  const top = H + rise;
  // prettier-ignore
  tri([-x, H, z,  0, top, -z,  0, top, z,   -x, H, z,  -x, H, -z,  0, top, -z], roof); // left slope
  // prettier-ignore
  tri([x, H, z,  0, top, z,  0, top, -z,   x, H, z,  0, top, -z,  x, H, -z], roof); // right slope
  tri([-x, H, z, 0, top, z, x, H, z], wallMat); // front gable

  /* the Hi3D elements */
  for (const part of kitParts(kit, space)) {
    const holder = new THREE.Group();
    holder.position.set(part.xCm / 100, part.yCm / 100, -part.zCm / 100);
    holder.rotation.y = (-part.rotationDeg * Math.PI) / 180;
    const stand = standIn(kit, part, keep, std);
    holder.add(stand);
    (part.element === "truss" ? trusses : group).add(holder);
    const url = kit.elements[part.element].modelUrl;
    if (!url) continue;
    loadModel(url)
      .then(({ scene, box }) => {
        if (disposed) return;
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
        invalidate();
      })
      .catch(() => {
        /* keep the stand-in */
      });
  }

  return {
    group,
    trusses,
    eaves: H,
    dispose: () => {
      disposed = true;
      for (const o of owned) o.dispose();
    },
  };
}

/* ───────── stand-ins: the same pieces as simple shapes, sized to the same place ───────── */

function standIn(kit: VenueKit, part: KitPart, keep: <T extends Owned>(x: T) => T, std: (color: string, roughness?: number) => THREE.MeshStandardMaterial): THREE.Group {
  const g = new THREE.Group();
  const w = part.widthCm / 100;
  const h = part.heightCm / 100;
  const box = (mat: THREE.Material, bw: number, bh: number, bd: number, x: number, y: number, z: number, rotZ = 0) => {
    const m = new THREE.Mesh(keep(new THREE.BoxGeometry(bw, bh, bd)), mat);
    m.position.set(x, y, z);
    m.rotation.z = rotZ;
    g.add(m);
  };
  const c = kit.colours;

  if (part.element === "truss") {
    // local frame: centred, base at the top of the walls
    const mat = std(c.timber, 0.85);
    const t = 0.16;
    box(mat, w, t, t, 0, t / 2, 0);
    box(mat, t, h, t, 0, h / 2, 0);
    const len = Math.hypot(w / 2, h);
    const a = Math.atan2(h, w / 2);
    box(mat, len, t, t, -w / 4, h / 2, 0, a);
    box(mat, len, t, t, w / 4, h / 2, 0, -a);
    return g;
  }

  if (part.element === "window") {
    // local frame: back on the wall at z = 0, coming into the room
    box(std("#f4f1e8", 0.6), w, h, 0.06, 0, h / 2, 0.03);
    box(std("#cfe3ea", 0.2), w - 0.16, h - 0.16, 0.02, 0, h / 2, 0.065);
    const curtain = std("#8b6a3b", 1);
    box(curtain, w * 0.2, h + 0.1, 0.05, -w * 0.45, h / 2 - 0.03, 0.1);
    box(curtain, w * 0.2, h + 0.1, 0.05, w * 0.45, h / 2 - 0.03, 0.1);
    return g;
  }

  // stage end. Local frame: front face at z = 0, the stage goes back from there.
  const rise = roofRiseCm(kit, { widthCm: part.widthCm }) / 100;
  const eaves = h - rise;
  const ow = w * 0.5; // stage opening
  const y0 = eaves * 0.28;
  const y1 = eaves * 0.86;
  const shape = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(w / 2, eaves), new THREE.Vector2(0, h), new THREE.Vector2(-w / 2, eaves)]);
  shape.holes.push(new THREE.Path([new THREE.Vector2(-ow / 2, y0), new THREE.Vector2(-ow / 2, y1), new THREE.Vector2(ow / 2, y1), new THREE.Vector2(ow / 2, y0)]));
  g.add(new THREE.Mesh(keep(new THREE.ShapeGeometry(shape)), std(c.wall, 1)));
  const wood = std("#b98a4e", 0.8);
  // timber panel above the opening, up into the gable
  const panel = new THREE.Shape([new THREE.Vector2(-ow * 0.62, y1), new THREE.Vector2(ow * 0.62, y1), new THREE.Vector2(ow * 0.62, eaves), new THREE.Vector2(0, h - rise * 0.12), new THREE.Vector2(-ow * 0.62, eaves)]);
  const panelMesh = new THREE.Mesh(keep(new THREE.ShapeGeometry(panel)), wood);
  panelMesh.position.z = 0.01;
  g.add(panelMesh);
  box(wood, ow + 0.2, y0, 0.06, 0, y0 / 2, 0.03); // stage front
  box(std("#141210", 1), ow, y1 - y0, 0.02, 0, (y0 + y1) / 2, -1.2); // dark stage behind
  box(std("#2a2622", 1), ow, 0.02, 1.2, 0, y0, -0.6); // stage floor
  const curtain = std("#8c1f24", 0.95);
  box(curtain, ow * 0.44, y1 - y0, 0.12, -ow * 0.28, (y0 + y1) / 2, -0.12);
  box(curtain, ow * 0.44, y1 - y0, 0.12, ow * 0.28, (y0 + y1) / 2, -0.12);
  const doorX = ow / 2 + (w / 2 - ow / 2) * 0.5;
  box(wood, 0.85, 2, 0.05, -doorX, 1, 0.025);
  box(wood, 0.85, 2, 0.05, doorX, 1, 0.025);
  return g;
}

/* ───────── floor boards ───────── */

/** One texture tile covers this many metres: 16 boards of 8 cm. */
const BOARD_TILE_M = 1.28;

function boardTexture(color: string): THREE.CanvasTexture {
  const n = 512;
  const cv = document.createElement("canvas");
  cv.width = cv.height = n;
  const g = cv.getContext("2d")!;
  const base = new THREE.Color(color);
  const hsl = { h: 0, s: 0, l: 0 };
  base.getHSL(hsl);
  // same boards every time: a small fixed-seed generator, not Math.random
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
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
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}
