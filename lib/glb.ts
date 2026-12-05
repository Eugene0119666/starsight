import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

/** Shared GLB cache: one download and decode per file, reused by every 3D scene on the page. Browser only. */

export interface LoadedModel {
  scene: THREE.Group;
  /** Bounding box in the model's own units. */
  box: THREE.Box3;
}

const cache = new Map<string, Promise<LoadedModel>>();
let loader: GLTFLoader | null = null;

export const asArray = <T,>(x: T | T[]): T[] => (Array.isArray(x) ? x : [x]);

export function loadModel(url: string): Promise<LoadedModel> {
  let p = cache.get(url);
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
    p.catch(() => cache.delete(url)); // let a later scene try again
    cache.set(url, p);
  }
  return p;
}
