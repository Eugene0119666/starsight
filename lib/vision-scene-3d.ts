import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import type { ScenePlan } from "./vision-scene";

/**
 * The browser half of lib/vision-scene: turn Claude's parts into meshes and export one binary GLB, as Jinyang's
 * builder did with trimesh. Each part keeps its name with a running number ("Front wall stage 004"), so
 * lib/venue-model can sort walls and roof for the cutaway and find the floor, stage and lawn.
 */

/** Rotations in degrees about fixed x, then y, then z (trimesh's "sxyz"), which is three.js order "ZYX". */
const ORDER = "ZYX";

export function buildScene(plan: ScenePlan): THREE.Group {
  const root = new THREE.Group();
  root.name = "Venue from photos (Claude vision)";
  const geos = {
    box: new THREE.BoxGeometry(1, 1, 1),
    cylinder: new THREE.CylinderGeometry(0.5, 0.5, 1, 28),
    sphere: new THREE.IcosahedronGeometry(0.5, 2),
  };
  const mats = new Map<string, THREE.MeshStandardMaterial>();
  plan.parts.forEach((part, i) => {
    let mat = mats.get(part.color);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({ color: part.color, roughness: 0.85, metalness: 0 });
      mats.set(part.color, mat);
    }
    const mesh = new THREE.Mesh(geos[part.shape], mat);
    const [px, py, pz] = part.position;
    const [sx, sy, sz] = part.size;
    const [rx, ry, rz] = part.rotation.map((d) => THREE.MathUtils.degToRad(d));
    mesh.position.set(px, py, pz);
    mesh.scale.set(sx, sy, sz);
    mesh.rotation.set(rx, ry, rz, ORDER);
    mesh.name = `${part.name} ${String(i).padStart(3, "0")}`;
    root.add(mesh);
  });
  return root;
}

export async function buildSceneGlb(plan: ScenePlan): Promise<ArrayBuffer> {
  const scene = buildScene(plan);
  try {
    const out = await new GLTFExporter().parseAsync(scene, { binary: true });
    if (!(out instanceof ArrayBuffer)) throw new Error("The venue could not be saved as a GLB.");
    return out;
  } finally {
    const owned = new Set<{ dispose: () => void }>();
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh) owned.add(o.geometry).add(o.material as THREE.Material);
    });
    owned.forEach((x) => x.dispose());
  }
}
