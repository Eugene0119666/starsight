"use client";

import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { buildKit } from "@/components/venue-kit-3d";
import { kitOf } from "@/lib/venue-kit";
import type { Space } from "@/lib/types";

/**
 * A Detailed pieces venue as one GLB, for its copy in Assets (Eugene, 6 Dec): the kit's code draws the venue as in the
 * 3D view and three.js exports it. Photo textures that are still loading are left out; the pieces venue has none.
 */
export async function buildVenueGlb(space: Space): Promise<ArrayBuffer> {
  const kit = kitOf(space);
  if (!kit) throw new Error("There is no drawn venue to save.");
  const built = buildKit(kit, space, () => {});
  const scene = new THREE.Scene();
  scene.add(built.group);
  const clones: THREE.Material[] = [];
  flattenInstances(built.group, clones);
  try {
    const out = await new GLTFExporter().parseAsync(scene, { binary: true });
    if (!(out instanceof ArrayBuffer)) throw new Error("The venue could not be saved as a GLB.");
    return out;
  } finally {
    scene.remove(built.group);
    built.dispose();
    clones.forEach((m) => m.dispose());
  }
}

/**
 * Instanced meshes (chandelier drops, ceiling coffers, flowers) become plain meshes, so the GLB needs no instancing
 * extension and every viewer, the asset thumbnail included, can open it.
 */
function flattenInstances(root: THREE.Object3D, clones: THREE.Material[]) {
  const found: THREE.InstancedMesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.InstancedMesh).isInstancedMesh) found.push(o as THREE.InstancedMesh);
  });
  const m = new THREE.Matrix4();
  const c = new THREE.Color();
  for (const inst of found) {
    const group = new THREE.Group();
    group.name = inst.name;
    group.position.copy(inst.position);
    group.quaternion.copy(inst.quaternion);
    group.scale.copy(inst.scale);
    const byColour = new Map<string, THREE.Material>();
    for (let i = 0; i < inst.count; i++) {
      let material = inst.material as THREE.Material;
      if (inst.instanceColor && !Array.isArray(inst.material) && "color" in material) {
        inst.getColorAt(i, c);
        const key = c.getHexString();
        let tinted = byColour.get(key);
        if (!tinted) {
          tinted = material.clone();
          (tinted as THREE.MeshStandardMaterial).color.multiply(c);
          byColour.set(key, tinted);
          clones.push(tinted);
        }
        material = tinted;
      }
      const mesh = new THREE.Mesh(inst.geometry, material);
      inst.getMatrixAt(i, m);
      mesh.applyMatrix4(m);
      group.add(mesh);
    }
    inst.parent?.add(group);
    inst.parent?.remove(inst);
  }
}
