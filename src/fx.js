import * as THREE from "three";

// High-definition smoke and darkness: soft, slowly churning puffs that face the camera.
// One draw call per cloud.
export const fxTime = { value: 0 };

const vertexShader = `
attribute vec4 puff; // xyz centre, w radius
attribute float seed;
uniform float time;
varying vec2 vUv;
varying float vSeed;
varying float vY;
void main() {
  vUv = position.xy;
  vSeed = seed;
  vec3 c = puff.xyz;
  float t = time * 0.25 + seed * 6.2831;
  c += vec3(sin(t), sin(t * 0.7) * 0.5, cos(t * 0.9)) * 0.12;
  vec4 world = modelMatrix * vec4(c, 1.0);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  world.xyz += (right * position.x + up * position.y) * puff.w;
  vY = world.y;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const fragmentShader = `
uniform float time;
uniform float opacity;
uniform vec3 shade;
uniform vec3 light;
varying vec2 vUv;
varying float vSeed;
varying float vY;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return v;
}
void main() {
  float r = length(vUv);
  if (r > 1.0) discard;
  vec2 p = vUv * 2.2 + vSeed * 31.0;
  float swirl = fbm(p + vec2(time * 0.07, -time * 0.05));
  float n = fbm(p * 1.4 + swirl * 2.2 - vec2(0.0, time * 0.09));
  float a = smoothstep(1.0, 0.15, r + (0.5 - n) * 0.9) * opacity * smoothstep(0.0, 0.45, vY);
  if (a < 0.01) discard;
  vec3 col = mix(shade, light, clamp(n * 1.2 + vUv.y * 0.35 - 0.15, 0.0, 1.0));
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}`;

const material = (shade, light, opacity) => new THREE.ShaderMaterial({
  uniforms: { time: fxTime, opacity: { value: opacity }, shade: { value: new THREE.Color(shade) }, light: { value: new THREE.Color(light) } },
  vertexShader, fragmentShader, transparent: true, depthWrite: false,
});
const looks = {
  smoke: material("#6f7076", "#e4e3e6", 0.5),
  darkness: material("#000002", "#1c1330", 0.95),
  darknessGM: material("#000002", "#2a1d46", 0.3),
};

// x, z, rx, rz are in grid squares.
export function cloud(kind, x, z, rx, rz, round) {
  const dark = kind !== "smoke";
  const count = Math.min(260, Math.max(36, Math.round(rx * rz * (dark ? 14 : 11))));
  const puffs = new Float32Array(count * 4);
  const seeds = new Float32Array(count);
  const random = (i, k) => { const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); };
  for (let i = 0; i < count; i++) {
    const size = Math.min(0.45 + random(i, 1) * 0.5, Math.max(0.35, Math.min(rx, rz) * 0.6));
    let dx, dz;
    if (round) {
      const r = Math.sqrt((i + 0.5) / count), a = i * 2.39996;
      dx = Math.cos(a) * r; dz = Math.sin(a) * r;
    } else {
      dx = ((i * 0.7548776662) % 1) * 2 - 1; dz = ((i * 0.5698402909) % 1) * 2 - 1;
    }
    // Keep each puff's edge close to the edge of the area.
    puffs.set([dx * Math.max(0, rx - size * 0.6), 0.2 + random(i, 2) * (dark ? 1.6 : 1.25), dz * Math.max(0, rz - size * 0.6), size], i * 4);
    seeds[i] = random(i, 3);
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  geometry.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3));
  geometry.setAttribute("puff", new THREE.InstancedBufferAttribute(puffs, 4));
  geometry.setAttribute("seed", new THREE.InstancedBufferAttribute(seeds, 1));
  geometry.instanceCount = count;
  const mesh = new THREE.Mesh(geometry, looks[kind]);
  mesh.position.set(x, 0, z);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.userData.own = true; // has its own geometry to free
  return mesh;
}
