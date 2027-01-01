import * as THREE from "three";

// The prop library: a catalog, and each model's shape fetched only when it is first needed.
const root = new URL("./props/", import.meta.url);
export const PROPS = {};
export const catalog = [];
export async function loadCatalog() {
  const res = await fetch(new URL("catalog.json", root));
  if (!res.ok) throw new Error("no prop catalog");
  const { items, alias } = await res.json();
  for (const def of items) PROPS[def.id] = def;
  catalog.push(...items);
  for (const [old, id] of Object.entries(alias)) PROPS[old] = { ...PROPS[id], id: old, model: id };
}
export const thumbUrl = (def) => new URL(`t/${def.id}.webp`, root).href;

const materials = {};
export function materialFor(pack, onLoad) {
  if (!materials[pack]) {
    const map = new THREE.TextureLoader().load(new URL(`tex/${pack}.png`, root).href, onLoad);
    map.flipY = false;
    map.colorSpace = THREE.SRGBColorSpace;
    materials[pack] = new THREE.MeshLambertMaterial({ map });
  }
  return materials[pack];
}

export async function loadGeometry(def) {
  const res = await fetch(new URL(`m/${def.model ?? def.id}.bin`, root));
  if (!res.ok) throw new Error("model missing");
  const data = await res.arrayBuffer();
  const [nv, ni] = new Uint32Array(data, 0, 2);
  let at = 8;
  const take = (Type, count) => {
    const out = new Type(data, at, count);
    at += count * Type.BYTES_PER_ELEMENT;
    return out;
  };
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(take(Float32Array, nv * 3), 3));
  g.setAttribute("uv", new THREE.BufferAttribute(take(Uint16Array, nv * 2), 2, true));
  g.setAttribute("normal", new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(take(Int8Array, nv * 4), 4), 3, 0, true));
  g.setIndex(new THREE.BufferAttribute(take(Uint16Array, ni), 1));
  return g;
}
export function blobTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  const fill = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  fill.addColorStop(0, "rgba(0,0,0,0.55)");
  fill.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = fill;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
