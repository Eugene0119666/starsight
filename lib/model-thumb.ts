"use client";

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

/**
 * One still picture of a GLB, for the asset library: loaded, framed from the front and a little above, drawn once
 * with a short-lived renderer, then everything is thrown away. Rejects if the file is not a model three.js can read.
 */
export async function renderModelThumb(url: string, px = 256): Promise<string> {
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url);
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  try {
    renderer.setSize(px, px, false);
    renderer.setPixelRatio(1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#f3efe7");
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = env;
    pmrem.dispose();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8070, 1.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(2, 4, 3);
    scene.add(sun);

    const model = gltf.scene;
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !m.geometry.getAttribute("normal")) m.geometry.computeVertexNormals();
    });
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const centre = box.getCenter(new THREE.Vector3());
    if (!(size.length() > 0)) throw new Error("empty model");
    model.position.sub(centre);
    scene.add(model);

    const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 1000);
    const r = size.length() / 2;
    const dist = r / Math.sin(THREE.MathUtils.degToRad(35 / 2)) * 1.05;
    camera.position.copy(new THREE.Vector3(0.35, 0.3, 1).normalize().multiplyScalar(dist));
    camera.near = dist / 100;
    camera.far = dist * 10;
    camera.updateProjectionMatrix();
    camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
    const data = renderer.domElement.toDataURL("image/jpeg", 0.85);

    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
        mat.dispose();
      }
    });
    env.dispose();
    return data;
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
