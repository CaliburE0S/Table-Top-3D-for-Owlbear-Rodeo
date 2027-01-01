import * as THREE from "three";
import { ONE_POSE } from "./shared.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

// Character models, fetched the first time a token uses them.
// Tip a standing model onto its side, centred on its square.
function onSide(model) {
  const group = new THREE.Group();
  group.add(model);
  model.rotation.z = Math.PI / 2;
  const box = new THREE.Box3().setFromObject(model);
  const center = box.getCenter(new THREE.Vector3());
  model.position.set(-center.x, -box.min.y, -center.z);
  return group;
}

const root = new URL("./minis/", import.meta.url);
const loader = new GLTFLoader();
const cache = new Map();

export function loadMini(name, pose) {
  const single = ONE_POSE.has(name);
  const key = `${name}-${single ? "ready" : pose}`;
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
    const copy = single && pose === "prone" ? onSide(model.clone(true)) : model.clone(true);
    copy.traverse((o) => { if (o.isMesh) o.material = o.material.clone(); });
    return copy;
  });
}
