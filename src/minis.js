import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

// Character models, fetched the first time a token uses them.
const root = new URL("./minis/", import.meta.url);
const loader = new GLTFLoader();
const cache = new Map();

export function loadMini(name, pose) {
  const key = `${name}-${pose}`;
  if (!cache.has(key)) {
    cache.set(key, loader.loadAsync(new URL(`${key}.glb`, root).href).then((gltf) => {
      gltf.scene.traverse((o) => {
        if (o.isMesh) o.material = new THREE.MeshLambertMaterial({ map: o.material.map });
      });
      return gltf.scene;
    }).catch((error) => { cache.delete(key); throw error; }));
  }
  // Shapes and textures are shared; materials are per token so one can be faded.
  return cache.get(key).then((model) => {
    const copy = model.clone(true);
    copy.traverse((o) => { if (o.isMesh) o.material = o.material.clone(); });
    return copy;
  });
}
