import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// Prop shapes, in grid squares, standing on y = 0. One geometry per type.
function paint(geometry, hex) {
  const color = new THREE.Color(hex);
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const count = g.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) color.toArray(colors, i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  g.deleteAttribute("uv");
  return g;
}
const box = (w, h, d, x, y, z, color) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color);
const cyl = (top, bottom, h, y, color, sides = 14) =>
  paint(new THREE.CylinderGeometry(top, bottom, h, sides).translate(0, y, 0), color);

function pillar() {
  return mergeGeometries([
    box(0.8, 0.2, 0.8, 0, 0.1, 0, "#8d8a83"),
    cyl(0.27, 0.3, 1.7, 1.05, "#a9a59c"),
    box(0.72, 0.2, 0.72, 0, 2.0, 0, "#8d8a83"),
  ]);
}
function barrel() {
  return mergeGeometries([
    cyl(0.38, 0.3, 0.45, 0.225, "#8a5a2e"),
    cyl(0.3, 0.38, 0.45, 0.675, "#8a5a2e"),
    cyl(0.39, 0.39, 0.07, 0.3, "#4a4a50"),
    cyl(0.39, 0.39, 0.07, 0.62, "#4a4a50"),
    cyl(0.27, 0.27, 0.04, 0.905, "#6e4622"),
  ]);
}
function crate() {
  const parts = [box(0.76, 0.76, 0.76, 0, 0.4, 0, "#a5743c")];
  for (const x of [-0.37, 0.37]) {
    for (const z of [-0.37, 0.37]) parts.push(box(0.1, 0.8, 0.1, x, 0.4, z, "#6b4724"));
  }
  for (const y of [0.05, 0.75]) {
    for (const s of [-0.37, 0.37]) {
      parts.push(box(0.8, 0.1, 0.1, 0, y, s, "#6b4724"), box(0.1, 0.1, 0.8, s, y, 0, "#6b4724"));
    }
  }
  return mergeGeometries(parts);
}
function wall() {
  const parts = [box(0.98, 1.2, 0.16, 0, 0.6, 0, "#57544f")];
  for (let row = 0; row < 4; row++) {
    const edges = row % 2 ? [-0.5, -0.25, 0.25, 0.5] : [-0.5, 0, 0.5];
    for (let i = 0; i < edges.length - 1; i++) {
      const w = edges[i + 1] - edges[i];
      parts.push(box(w - 0.03, 0.27, 0.2, edges[i] + w / 2, 0.15 + row * 0.3, 0, (row + i) % 2 ? "#8e8a82" : "#9b968d"));
    }
  }
  return mergeGeometries(parts);
}

export const PROPS = {
  pillar: { label: "Pillar", build: pillar, shape: "CIRCLE", w: 0.8, h: 0.8, sound: "stone" },
  barrel: { label: "Barrel", build: barrel, shape: "CIRCLE", w: 0.8, h: 0.8, sound: "wood" },
  box: { label: "Box", build: crate, shape: "RECTANGLE", w: 0.8, h: 0.8, sound: "wood" },
  wall: { label: "Wall", build: wall, shape: "RECTANGLE", w: 1, h: 0.2, sound: "stone" },
};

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
