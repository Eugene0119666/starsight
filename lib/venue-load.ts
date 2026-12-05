import * as THREE from "three";
import { loadModel } from "./glb";
import { fitVenue, namedArea, namedSide, type Part, type VenueFit } from "./venue-model";

/**
 * The browser half of lib/venue-model: read a loaded venue's parts (name and bounding box of each mesh) and fit it.
 * Browser only.
 */

export interface VenuePart extends Part {
  mesh: THREE.Mesh;
}

/** Each mesh under root with its world bounding box, in root's own units. Root's matrices must be up to date. */
export function partsOf(root: THREE.Object3D): VenuePart[] {
  const out: VenuePart[] = [];
  root.updateMatrixWorld(true);
  const inv = root.parent ? root.parent.matrixWorld.clone().invert() : null;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.boundingBox ?? mesh.geometry.computeBoundingBox();
    const m = inv ? inv.clone().multiply(mesh.matrixWorld) : mesh.matrixWorld;
    const b = mesh.geometry.boundingBox!.clone().applyMatrix4(m);
    if (b.isEmpty()) return;
    // a node with several materials loads as a group (named after the node) holding one mesh per material
    const name = [mesh.name, mesh.parent?.name ?? ""].find((n) => namedSide(n) || namedArea(n)) ?? (mesh.name || mesh.parent?.name || "");
    out.push({ name, min: [b.min.x, b.min.y, b.min.z], max: [b.max.x, b.max.y, b.max.z], mesh });
  });
  return out;
}

/** Load a venue model and fit it to a width, for the size report on the brief. */
export async function loadVenueFit(url: string, widthCm: number): Promise<VenueFit> {
  const { scene } = await loadModel(url);
  return fitVenue(partsOf(scene), widthCm);
}
