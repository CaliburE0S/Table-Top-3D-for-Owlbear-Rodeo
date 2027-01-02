import * as THREE from "three";
import { ONE_POSE } from "./shared.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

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
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const cache = new Map();

function fetchModel(key, hd) {
  const id = `${hd ? "hd/" : ""}${key}`;
  if (!cache.has(id)) {
    cache.set(id, loader.loadAsync(new URL(`${id}.glb`, root).href).then((gltf) => {
      gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        const { map, normalMap, normalScale } = o.material;
        if (hd && map) map.anisotropy = 8;
        o.material = new THREE.MeshLambertMaterial(hd && normalMap ? { map, normalMap, normalScale } : { map });
      });
      return gltf.scene;
    }).catch((error) => { cache.delete(id); throw error; }));
  }
  return cache.get(id);
}

export function loadMini(name, pose, hd = false) {
  const single = ONE_POSE.has(name);
  const key = `${name}-${single ? "ready" : pose}`;
  // If the sharp copy can't be fetched, the regular one still shows.
  const source = hd ? fetchModel(key, true).catch(() => fetchModel(key, false)) : fetchModel(key, false);
  // Shapes and textures are shared; materials are per token so one can be faded.
  return source.then((model) => {
    const copy = single && pose === "prone" ? onSide(model.clone(true)) : model.clone(true);
    copy.traverse((o) => { if (o.isMesh) o.material = o.material.clone(); });
    return copy;
  });
}
