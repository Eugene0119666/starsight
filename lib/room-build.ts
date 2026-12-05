import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import {
  ROOM_COLOURS,
  averageHex,
  floorAndCeilingPoints,
  meanColour,
  rectify,
  rgbOf,
  roomPlan,
  textureSize,
  wallColour,
  type Quad,
  type RoomSpec,
  type Wall,
} from "./room-from-photos";

/**
 * The browser half of lib/room-from-photos: read the wall photos, straighten them, and export the room as one GLB with
 * the photos on its walls. Browser only.
 */

export interface WallPhoto {
  src: string;
  quad: Quad;
}

export interface Pixels {
  data: Uint8ClampedArray;
  w: number;
  h: number;
}

/** Longest side a photo is read at. Larger photos add memory, not detail, at the texture sizes below. */
const READ_MAX = 2048;
/** Longest side of a straightened wall picture in the GLB. */
const TEXTURE_MAX = 1536;

/** A photo's pixels, scaled down to at most `max` pixels on its long side. */
export async function readPixels(src: string, max = READ_MAX): Promise<Pixels> {
  const img = new Image();
  img.decoding = "async";
  img.src = src;
  await img.decode().catch(() => {
    throw new Error("This picture could not be read. Try a JPEG or PNG.");
  });
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * k));
  const h = Math.max(1, Math.round(img.naturalHeight * k));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  return { data: ctx.getImageData(0, 0, w, h).data, w, h };
}

/** The marked wall straightened onto a canvas of outW × outH. */
export function straighten(px: Pixels, quad: Quad, outW: number, outH: number, fill?: string): HTMLCanvasElement {
  const out = rectify(px.data, px.w, px.h, quad, outW, outH, fill ? rgbOf(fill) : undefined);
  const c = document.createElement("canvas");
  c.width = outW;
  c.height = outH;
  c.getContext("2d")!.putImageData(new ImageData(out, outW, outH), 0, 0);
  return c;
}

/**
 * Build the room and export it as a binary GLB. Walls with a photo carry it, straightened, on their inner face; the
 * others take the photos' mean wall colour. Floor and ceiling colours come from just below and above the marked walls.
 */
export async function buildRoomGlb(spec: RoomSpec, photos: Partial<Record<Wall, WallPhoto>>, read: (src: string) => Promise<Pixels> = readPixels): Promise<ArrayBuffer> {
  const loaded = await Promise.all(
    (Object.entries(photos) as [Wall, WallPhoto | undefined][])
      .filter((e): e is [Wall, WallPhoto] => !!e[1])
      .map(async ([wall, p]) => ({ wall, quad: p.quad, px: await read(p.src) })),
  );
  const shots = loaded.map((s) => {
    const { floor, ceiling } = floorAndCeilingPoints(s.quad);
    return {
      ...s,
      wallColour: wallColour(s.px.data, s.px.w, s.px.h, s.quad),
      floor: meanColour(s.px.data, s.px.w, s.px.h, floor),
      ceiling: meanColour(s.px.data, s.px.w, s.px.h, ceiling),
    };
  });
  const wallMean = averageHex(shots.map((s) => s.wallColour)) ?? ROOM_COLOURS.wall;
  const plan = roomPlan(spec, {
    wall: wallMean,
    floor: averageHex(shots.map((s) => s.floor)) ?? ROOM_COLOURS.floor,
    ceiling: averageHex(shots.map((s) => s.ceiling)) ?? ROOM_COLOURS.ceiling,
  });

  const scene = new THREE.Scene();
  scene.name = "Room from photos";
  const textures: THREE.Texture[] = [];
  const materials: THREE.Material[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  try {
    for (const b of plan.boxes) {
      // a wall with a photo takes that photo's colour on its edges and outside
      const own = shots.find((s) => b.name.toLowerCase() === `${s.wall} wall`)?.wallColour;
      const mat = new THREE.MeshStandardMaterial({ color: own ?? b.color, roughness: 0.92, metalness: 0 });
      const geo = new THREE.BoxGeometry(...b.size);
      materials.push(mat);
      geometries.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = b.name;
      mesh.position.set(...b.center);
      scene.add(mesh);
    }
    for (const p of plan.photos) {
      const shot = shots.find((s) => s.wall === p.wall);
      if (!shot) continue;
      const { w, h } = textureSize(p.width, p.height, TEXTURE_MAX);
      const tex = new THREE.CanvasTexture(straighten(shot.px, shot.quad, w, h, shot.wallColour ?? wallMean));
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.userData.mimeType = "image/jpeg";
      const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 1, metalness: 0 });
      const geo = new THREE.PlaneGeometry(p.width, p.height);
      textures.push(tex);
      materials.push(mat);
      geometries.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = p.name;
      mesh.position.set(...p.center);
      mesh.rotation.y = p.rotY;
      scene.add(mesh);
    }
    const out = await new GLTFExporter().parseAsync(scene, { binary: true });
    if (!(out instanceof ArrayBuffer)) throw new Error("The venue could not be saved as a GLB.");
    return out;
  } finally {
    textures.forEach((t) => t.dispose());
    materials.forEach((m) => m.dispose());
    geometries.forEach((g) => g.dispose());
  }
}
