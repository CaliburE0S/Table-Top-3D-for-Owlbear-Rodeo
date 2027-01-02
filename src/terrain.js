import * as THREE from "three";

// Hills and ridges: a grid of heights laid over the map. Heights are in grid
// squares, saved in quarter squares, and everything outside the map is ground level.
const STEP = 0.25;
const TOP = 24; // saved values 0..24, so up to 6 squares

export function encode(data) {
  let out = "", i = 0;
  while (i < data.length) {
    const v = Math.max(0, Math.min(TOP, Math.round(data[i] / STEP)));
    let n = 1;
    while (i + n < data.length && Math.round(data[i + n] / STEP) === v) n++;
    out += String.fromCharCode(65 + v) + (n > 1 ? n : "");
    i += n;
  }
  return out;
}

export function decode(text, length) {
  const data = new Float32Array(length);
  let i = 0;
  for (const [, letter, count] of String(text).matchAll(/([A-Y])(\d*)/g)) {
    const n = Math.min(Number(count) || 1, length - i);
    data.fill((letter.charCodeAt(0) - 65) * STEP, i, i + n);
    i += n;
  }
  return data;
}

export function createTerrain() {
  let x0 = 0, z0 = 0, w = 0, h = 0, cols = 0, rows = 0, res = 1;
  let data = new Float32Array(0);
  let max = 0;
  let saved = "";
  let stroke = null; // {base, weight}
  const measure = () => { max = 0; for (const v of data) if (v > max) max = v; };

  function at(x, z) {
    if (!max) return 0;
    const u = (x - x0) * res, v = (z - z0) * res;
    if (u < 0 || v < 0 || u > cols - 1 || v > rows - 1) return 0;
    const i = Math.min(cols - 2, Math.floor(u)), j = Math.min(rows - 2, Math.floor(v));
    const fu = u - i, fv = v - j, k = j * cols + i;
    return (data[k] * (1 - fu) + data[k + 1] * fu) * (1 - fv) + (data[k + cols] * (1 - fu) + data[k + cols + 1] * fu) * fv;
  }

  return {
    at,
    get flat() { return !max; },
    get max() { return max; },
    get size() { return { x0, z0, w, h, cols, rows, res }; },
    // Fit the grid to the map. rect is the map's footprint in grid squares.
    frame(rect) {
      const r = Math.max(1, Math.min(4, Math.floor(Math.sqrt(20000 / (rect.w * rect.h)))));
      const c = Math.max(2, Math.round(rect.w * r) + 1), n = Math.max(2, Math.round(rect.h * r) + 1);
      [x0, z0, w, h] = [rect.x - rect.w / 2, rect.z - rect.h / 2, rect.w, rect.h];
      if (c === cols && n === rows && r === res) return false;
      [cols, rows, res] = [c, n, r];
      data = new Float32Array(cols * rows);
      saved = "";
      max = 0;
      stroke = null;
      return true;
    },
    // Take what's saved in the scene. Returns true if the ground changed.
    load(value) {
      if (stroke) return false;
      const text = value && value.w === cols && value.h === rows ? value.d : "";
      if (text === saved) return false;
      saved = text;
      data = decode(text, cols * rows);
      measure();
      return true;
    },
    save() {
      saved = /^A\d*$/.test(encode(data)) ? "" : encode(data);
      data = decode(saved, cols * rows);
      measure();
      return saved ? { w: cols, h: rows, d: saved } : undefined;
    },
    begin() { stroke = { base: data.slice(), weight: new Float32Array(data.length) }; },
    end() { const before = stroke?.base; stroke = null; return before; },
    restore(previous) { if (previous.length === data.length) { data = previous.slice(); measure(); } },
    clear() { data.fill(0); max = 0; },
    // One dab. target is a height, or null to smooth. soft widens the slope at the edge.
    paint(x, z, radius, target, soft) {
      if (!stroke) return;
      const inner = soft ? 0.25 : 0.8;
      const from = target === null ? data.slice() : null;
      const i0 = Math.max(0, Math.floor((x - radius - x0) * res)), i1 = Math.min(cols - 1, Math.ceil((x + radius - x0) * res));
      const j0 = Math.max(0, Math.floor((z - radius - z0) * res)), j1 = Math.min(rows - 1, Math.ceil((z + radius - z0) * res));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const d = Math.hypot(x0 + i / res - x, z0 + j / res - z) / radius;
          if (d > 1) continue;
          const t = Math.max(0, (d - inner) / (1 - inner));
          const f = 1 - t * t * (3 - 2 * t);
          const k = j * cols + i;
          if (target === null) {
            let sum = 0, n = 0;
            for (let b = Math.max(0, j - 1); b <= Math.min(rows - 1, j + 1); b++) {
              for (let a = Math.max(0, i - 1); a <= Math.min(cols - 1, i + 1); a++) { sum += from[b * cols + a]; n++; }
            }
            data[k] += (sum / n - data[k]) * f * 0.5;
          } else if (f > stroke.weight[k]) {
            stroke.weight[k] = f;
            data[k] = stroke.base[k] + (target - stroke.base[k]) * f;
          }
        }
      }
      measure();
    },
    // Where a ray first meets the ground.
    hit(ray, out) {
      const { origin: o, direction: d } = ray;
      if (max && d.y < -1e-4) {
        let t = Math.max(0, (max - o.y) / d.y);
        const end = -o.y / d.y;
        for (let last = t; t <= end + 0.15; last = t, t += 0.15) {
          if (o.y + d.y * t > at(o.x + d.x * t, o.z + d.z * t)) continue;
          let a = last, b = t;
          for (let n = 0; n < 10; n++) {
            const m = (a + b) / 2;
            if (o.y + d.y * m > at(o.x + d.x * m, o.z + d.z * m)) a = m; else b = m;
          }
          return out.copy(d).multiplyScalar(b).add(o);
        }
      }
      if (Math.abs(d.y) < 1e-6 || -o.y / d.y < 0) return null;
      return out.copy(d).multiplyScalar(-o.y / d.y).add(o);
    },
  };
}

// The map picture stretched over the ground, with slopes shaded so they read.
// map: {x, z, w, h} in squares before rotation, yaw in radians.
export function drape(terrain, map, yaw) {
  const { x0, z0, w, h, cols, rows, res } = terrain.size;
  const position = [], uv = [], color = [], index = [];
  const light = new THREE.Vector3(-0.45, 0.8, -0.35).normalize(), normal = new THREE.Vector3();
  const cos = Math.cos(yaw), sin = Math.sin(yaw), e = 1 / res;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = x0 + Math.min(w, i / res), z = z0 + Math.min(h, j / res), y = terrain.at(x, z);
      position.push(x, y, z);
      const dx = x - map.x, dz = z - map.z;
      uv.push((dx * cos - dz * sin) / map.w + 0.5, 0.5 - (dx * sin + dz * cos) / map.h);
      normal.set(terrain.at(x - e, z) - terrain.at(x + e, z), 2 * e, terrain.at(x, z - e) - terrain.at(x, z + e)).normalize();
      const shade = Math.max(0.35, Math.min(1.25, 1 + (normal.dot(light) - light.y) * 0.9 + y * 0.03));
      color.push(shade, shade, shade);
    }
  }
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const a = j * cols + i, b = a + 1, c = a + cols, d = c + 1;
      index.push(a, c, b, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
  geometry.setIndex(index);

  // Rock faces round the outside, where raised ground meets the edge of the map.
  const side = [];
  const edge = (a, b) => {
    const ax = position[a * 3], ay = position[a * 3 + 1], az = position[a * 3 + 2];
    const bx = position[b * 3], by = position[b * 3 + 1], bz = position[b * 3 + 2];
    if (ay || by) side.push(ax, ay, az, ax, 0, az, bx, by, bz, bx, by, bz, ax, 0, az, bx, 0, bz);
  };
  for (let i = 0; i < cols - 1; i++) { edge(i, i + 1); edge((rows - 1) * cols + i, (rows - 1) * cols + i + 1); }
  for (let j = 0; j < rows - 1; j++) { edge(j * cols, (j + 1) * cols); edge(j * cols + cols - 1, (j + 1) * cols + cols - 1); }
  const skirt = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(side, 3));
  return { geometry, skirt };
}
