import OBR, { buildShape, buildImage } from "@owlbear-rodeo/sdk";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { KEY, CHANNEL, PIECE_LAYERS, MINIS, MINI_SCALE, ONE_POSE, minisFor, isFoe, FOOTPRINT, ZONES, SPELLS, miniFor, autoHideStep, canMove, canDelete, snap, insideZone } from "./shared.js";
import { PROPS, catalog, loadCatalog, thumbUrl, materialFor, loadGeometry, blobTexture } from "./models.js";
import { spellLayer, buildTemplate, resizeDraft, covers, reachOf } from "./spells.js";
import { LINK_KEY, mySheets, readHealth } from "./link.js";
import { loadMini } from "./minis.js";
import { createTerrain, drape } from "./terrain.js";
import { cloud, fxTime } from "./fx.js";
import { sound, play, unlock } from "./sounds.js";

const $ = (id) => document.getElementById(id);
const store = {
  get(k, fallback) { try { return JSON.parse(localStorage.getItem(`tt3d.${k}`)) ?? fallback; } catch { return fallback; } },
  set(k, v) { try { localStorage.setItem(`tt3d.${k}`, JSON.stringify(v)); } catch { /* storage can be blocked */ } },
};
const touch = matchMedia("(pointer: coarse)").matches;

// ---------- renderer ----------
const view = $("view");
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "low-power" });
view.appendChild(renderer.domElement);
renderer.domElement.style.touchAction = "none";
const scene = new THREE.Scene();
scene.background = new THREE.Color("#1e2230");
const sky = new THREE.HemisphereLight("#ffffff", "#55504a", 2.2);
scene.add(sky);
const sun = new THREE.DirectionalLight("#ffffff", 1.2);
sun.position.set(4, 10, 6);
scene.add(sun);
// Layer 1 is drawn last, over smoke and darkness, for the party's own minis.
sky.layers.enable(1);
sun.layers.enable(1);
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 2000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.maxPolarAngle = Math.PI * 0.47;
controls.minDistance = 3;
controls.screenSpacePanning = false;

let hd = store.get("hd", false);
// The GM can preview the board as players see it. This changes what's drawn, not what the GM may do.
let peek = false;
const seesAll = () => me.role === "GM" && !peek;
function resize() {
  const w = view.clientWidth || 1;
  const h = view.clientHeight || 1;
  renderer.setPixelRatio(Math.min(hd ? Math.max(devicePixelRatio, 1.5) : devicePixelRatio, 2));
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  requestRender();
}
new ResizeObserver(resize).observe(view);

// ---------- draw only when something changes ----------
let frame = 0;
let last = 0;
function requestRender() {
  if (!frame) frame = requestAnimationFrame(render);
}
controls.addEventListener("change", requestRender);

// ---------- state ----------
let dpi = 150;
let gridType = "SQUARE";
let gridScale = null;
const me = { role: "PLAYER", permissions: [], playerId: "", connectionId: "" };
let items = [];
let mapId = null;
let mapRect = null; // {x, z, w, h} in squares
let mapMesh = null;
let mapUrl = "";
let sceneMeta = {};
const terrain = createTerrain();
const flatMap = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const skirt = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: "#3d342b", side: THREE.DoubleSide }));
scene.add(skirt);
let mapPlace = null; // the map before rotation, for laying its picture over the ground
const pieces = new Map();
const boundsCache = new Map();

async function boundsOf(item) {
  const key = `${item.id}:${item.lastModified}:${dpi}`;
  const cached = boundsCache.get(item.id);
  if (cached?.key === key) return cached.value;
  const value = await OBR.scene.items.getItemBounds([item.id]);
  boundsCache.set(item.id, { key, value });
  return value;
}
const imageSize = (item) => [
  (item.image.width / item.grid.dpi) * Math.abs(item.scale.x),
  (item.image.height / item.grid.dpi) * Math.abs(item.scale.y),
];
const yawOf = (item) => -THREE.MathUtils.degToRad(item.rotation || 0);

// ---------- textures ----------
const textures = new Map();
function loadTexture(url, maxSize) {
  const key = `${url}|${maxSize}`;
  if (!textures.has(key)) {
    textures.set(key, new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = 4;
        resolve(texture);
      };
      img.onerror = () => { textures.delete(key); reject(new Error("image blocked")); };
      img.src = url;
    }));
  }
  return textures.get(key);
}

// ---------- map and grid ----------
let gridLines = null;
let showGrid = store.get("grid", true);
// Grid lines are flat strips with real width: a dark edge with a light middle,
// so they read on both dark and bright maps.
function gridStrips(width, y, color, opacity) {
  const { x, z, w, h } = mapRect;
  const x0 = x - w / 2, x1 = x + w / 2, z0 = z - h / 2, z1 = z + h / 2;
  const points = [];
  const pieces = terrain.flat ? 1 : terrain.size.res * 2;
  // Edge lines hang a hair past the map, so read their height from just inside it.
  const inside = (v, low, high) => Math.max(low + 0.001, Math.min(high - 0.001, v));
  const up = (px, pz) => y + (terrain.flat ? 0 : terrain.at(inside(px, x0, x1), inside(pz, z0, z1)) + 0.015);
  // A line from a to b with side offset (ox, oz), cut short enough to follow the ground.
  const strip = (ax, az, bx, bz, ox, oz) => {
    const n = terrain.flat ? 1 : Math.ceil(Math.hypot(bx - ax, bz - az) * pieces);
    for (let k = 0; k < n; k++) {
      const px = ax + ((bx - ax) * k) / n, pz = az + ((bz - az) * k) / n;
      const qx = ax + ((bx - ax) * (k + 1)) / n, qz = az + ((bz - az) * (k + 1)) / n;
      const p0 = [px - ox, up(px - ox, pz - oz), pz - oz], p1 = [px + ox, up(px + ox, pz + oz), pz + oz];
      const q0 = [qx - ox, up(qx - ox, qz - oz), qz - oz], q1 = [qx + ox, up(qx + ox, qz + oz), qz + oz];
      // Wound to face upwards whichever way the line runs.
      if (ox) points.push(...p0, ...q0, ...p1, ...p1, ...q0, ...q1);
      else points.push(...p0, ...p1, ...q0, ...p1, ...q1, ...q0);
    }
  };
  const r = width / 2;
  for (let i = Math.ceil(x0 - 0.001); i <= x1 + 0.001; i++) strip(i, z0, i, z1, r, 0);
  for (let j = Math.ceil(z0 - 0.001); j <= z1 + 0.001; j++) strip(x0, j, x1, j, 0, r);
  const geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
  return new THREE.Mesh(geometry, material);
}
function buildGrid() {
  if (gridLines) {
    scene.remove(gridLines);
    for (const m of gridLines.children) { m.geometry.dispose(); m.material.dispose(); }
    gridLines = null;
  }
  if (!mapRect || !showGrid || gridType !== "SQUARE") return;
  gridLines = new THREE.Group();
  gridLines.add(gridStrips(0.05, 0.008, "#000000", 0.6), gridStrips(0.018, 0.012, "#ffffff", 0.65));
  scene.add(gridLines);
}

async function syncMap(item) {
  const bounds = item && (await boundsOf(item));
  if (!item) {
    if (mapMesh) { scene.remove(mapMesh); mapMesh = null; }
    mapRect = null; mapUrl = "";
    terrain.clear();
    skirt.visible = false;
    buildGrid();
    return;
  }
  const [w, h] = imageSize(item);
  const rect = { x: bounds.center.x / dpi, z: bounds.center.y / dpi, w, h };
  const changed = !mapRect || ["x", "z", "w", "h"].some((k) => Math.abs(mapRect[k] - rect[k]) > 0.001);
  const fresh = item.image.url !== mapUrl;
  if (!mapMesh) {
    mapMesh = new THREE.Mesh(flatMap, new THREE.MeshBasicMaterial({ color: "#55584f", polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
    scene.add(mapMesh);
  }
  const turned = Math.round((item.rotation || 0) / 90) % 2 !== 0;
  mapPlace = { ...rect, yaw: yawOf(item) };
  mapRect = rect;
  const reframed = terrain.frame({ x: rect.x, z: rect.z, w: turned ? rect.h : rect.w, h: turned ? rect.w : rect.h });
  const loaded = !sculpt.stroking && terrain.load(sceneMeta[terrainKey()]);
  if (reframed || loaded || changed) shapeGround();
  else placeMap();
  if (fresh) {
    mapUrl = item.image.url;
    resetView(false);
    const size = Math.min(renderer.capabilities.maxTextureSize, touch ? 2048 : 4096);
    loadTexture(mapUrl, size).then((texture) => {
      if (mapUrl !== item.image.url) return;
      mapMesh.material.map = texture;
      mapMesh.material.color.set("#ffffff");
      mapMesh.material.needsUpdate = true;
      requestRender();
    }).catch(() => toast("The map image could not be loaded into 3D."));
  }
}

const terrainKey = () => `${KEY.terrain}/${mapId}`;
// Flat maps stay a simple rectangle; raised ones get a mesh that follows the ground.
function placeMap() {
  if (!mapMesh) return;
  if (terrain.flat) {
    mapMesh.position.set(mapPlace.x, 0, mapPlace.z);
    mapMesh.scale.set(mapPlace.w, 1, mapPlace.h);
    mapMesh.rotation.y = mapPlace.yaw;
  } else {
    mapMesh.position.set(0, 0, 0);
    mapMesh.scale.set(1, 1, 1);
    mapMesh.rotation.y = 0;
  }
}
let groundVersion = 0;
function shapeGround() {
  if (!mapMesh) return;
  if (mapMesh.geometry !== flatMap) mapMesh.geometry.dispose();
  skirt.geometry.dispose();
  skirt.visible = !terrain.flat;
  if (terrain.flat) { mapMesh.geometry = flatMap; skirt.geometry = new THREE.BufferGeometry(); }
  else ({ geometry: mapMesh.geometry, skirt: skirt.geometry } = drape(terrain, mapPlace, mapPlace.yaw));
  if (mapMesh.material.vertexColors !== !terrain.flat) {
    mapMesh.material.vertexColors = !terrain.flat;
    mapMesh.material.needsUpdate = true;
  }
  placeMap();
  buildGrid();
  for (const sp of spells.all()) spells.place(sp);
  groundVersion++;
  requestRender();
}

// The ground under a piece: the highest point near its middle, so it never sinks in.
function floorUnder(x, z, size) {
  if (terrain.flat) return 0;
  const r = Math.min(size, 3) * 0.22;
  return Math.max(terrain.at(x, z), terrain.at(x - r, z), terrain.at(x + r, z), terrain.at(x, z - r), terrain.at(x, z + r));
}

function resetView(forget) {
  if (!mapRect) return;
  const saved = !forget && store.get(`cam.${mapId}`, null);
  if (saved) {
    camera.position.fromArray(saved.p);
    controls.target.fromArray(saved.t);
  } else {
    const d = Math.max(mapRect.w / Math.max(camera.aspect, 0.5), mapRect.h) * 1.25 + 3;
    controls.target.set(mapRect.x, 0, mapRect.z);
    camera.position.set(mapRect.x, d * 0.75, mapRect.z + d * 0.66);
  }
  controls.maxDistance = Math.max(mapRect.w, mapRect.h) * 3 + 10;
  controls.update();
  requestRender();
}
controls.addEventListener("end", () => {
  if (mapId) store.set(`cam.${mapId}`, { p: camera.position.toArray(), t: controls.target.toArray() });
});

// ---------- pieces ----------
const MAX_PROPS = 400;
const propMeshes = {};
const wanted = new Map(); // how many of each prop type are on the map
const loading = new Set();

// One instanced mesh per prop type in use, made on demand and grown as needed.
async function ensureMesh(type) {
  const need = wanted.get(type) ?? 0;
  const old = propMeshes[type];
  if (loading.has(type) || (old && old.instanceMatrix.count >= need) || !need) return;
  loading.add(type);
  try {
    const geometry = old ? old.geometry : await loadGeometry(PROPS[type]);
    let room = 8;
    while (room < (wanted.get(type) ?? 0)) room *= 2;
    const mesh = new THREE.InstancedMesh(geometry, materialFor(PROPS[type].pack, requestRender), Math.min(room, MAX_PROPS));
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.userData.ids = [];
    if (old) { scene.remove(old); old.dispose(); }
    propMeshes[type] = mesh;
    scene.add(mesh);
    requestRender();
  } catch {
    toast("A prop model didn't load. Close and reopen the window.");
  } finally {
    loading.delete(type);
  }
}
const shadows = new THREE.InstancedMesh(
  new THREE.PlaneGeometry(1.1, 1.1).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false }),
  MAX_PROPS * 2,
);
shadows.frustumCulled = false;
scene.add(shadows);

const baseGeometry = new THREE.CylinderGeometry(0.42, 0.45, 0.1, 24).translate(0, 0.05, 0);
const baseMaterials = {
  hero: new THREE.MeshLambertMaterial({ color: "#3b3f52" }),
  enemy: new THREE.MeshLambertMaterial({ color: "#8e2a2a" }),
};
const cardGeometry = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);

function makePiece(item, type) {
  const holder = new THREE.Object3D();
  const body = new THREE.Object3D();
  holder.add(body);
  const piece = {
    id: item.id, type, holder, body, size: 1,
    x: 0, z: 0, tx: 0, tz: 0, itemX: null, itemZ: null,
    lift: 0, tiltX: 0, tiltZ: 0, tvx: 0, tvz: 0,
    wiggle: -1, heldBy: null, heldAt: 0, landing: false,
    pose: "ready", url: "", mini: null, miniKey: "", turn: null, deg: null, vx: 0, vz: 0, touching: new Set(),
  };
  if (type === "standee") {
    piece.base = new THREE.Mesh(baseGeometry, baseMaterials.hero);
    piece.card = new THREE.Mesh(cardGeometry, new THREE.MeshBasicMaterial({ color: "#c9b98f", side: THREE.DoubleSide, alphaTest: 0.35 }));
    piece.card.position.y = 0.1;
    body.add(piece.base, piece.card);
    holder.userData.id = item.id;
    scene.add(holder);
  }
  pieces.set(item.id, piece);
  return piece;
}

function removePiece(piece) {
  if (piece.type === "standee") {
    scene.remove(piece.holder);
    piece.card.material.dispose();
    dropMini(piece);
  }
  pieces.delete(piece.id);
  if (selected === piece.id) selected = null;
  if (drag?.piece === piece) endDrag(true);
}

function styleStandee(piece, item) {
  const [w, h] = imageSize(item);
  // A mini fills the token's squares; taller token art must not inflate it.
  piece.size = (miniFor(item) ? Math.min(w, h) : Math.max(w, h)) || 1;
  const width = piece.size * 0.95; // never wider than the base
  const height = width / (w / h || 1);
  piece.base.scale.set(piece.size, 1, piece.size);
  piece.base.material = seesAll() && item.metadata[KEY.enemy] ? baseMaterials.enemy : baseMaterials.hero;
  const squash = piece.pose === "crouch" ? 0.62 : 1;
  piece.card.scale.set(width, height * squash, 1);
  const prone = piece.pose === "prone";
  piece.card.rotation.set(prone ? -Math.PI / 2 : -0.3, 0, 0);
  piece.card.position.set(0, prone ? 0.13 : 0.1, prone ? height / 2 : 0);
  const material = piece.card.material;
  const ghost = !item.visible;
  material.transparent = ghost;
  material.opacity = ghost ? 0.4 : 1;
  material.needsUpdate = true;
  styleMini(piece, item);
  if (piece.url !== item.image.url) {
    piece.url = item.image.url;
    loadTexture(piece.url, 512).then((texture) => {
      material.map = texture;
      material.color.set("#ffffff");
      material.needsUpdate = true;
      requestRender();
    }).catch(() => toast(`Couldn't load the art for ${item.text?.plainText || item.name}.`));
  }
}

function dropMini(piece) {
  if (!piece.mini) return;
  piece.body.remove(piece.mini);
  piece.mini.traverse((o) => { if (o.isMesh) o.material.dispose(); });
  piece.mini = null;
}

function fadeMini(piece) {
  const ghost = !piece.item.visible;
  piece.mini?.traverse((o) => {
    if (!o.isMesh || o.material.transparent === ghost) return;
    o.material.transparent = ghost;
    o.material.opacity = ghost ? 0.4 : 1;
    o.material.needsUpdate = true;
  });
}

function styleMini(piece, item) {
  const name = miniFor(item);
  const key = name ? `${name}-${piece.pose}${hd ? "-hd" : ""}` : "";
  piece.mini?.scale.setScalar(piece.size * (MINI_SCALE[name] ?? 1));
  fadeMini(piece);
  piece.card.visible = !piece.mini;
  if (piece.miniKey === key) return;
  piece.miniKey = key;
  if (!name) { dropMini(piece); piece.card.visible = true; return; }
  loadMini(name, piece.pose, hd).then((model) => {
    if (piece.miniKey !== key || pieces.get(piece.id) !== piece) return;
    dropMini(piece);
    piece.mini = model;
    model.position.y = 0.1;
    model.scale.setScalar(piece.size * (MINI_SCALE[name] ?? 1));
    piece.body.add(model);
    piece.card.visible = false;
    fadeMini(piece);
    requestRender();
    // Have the other poses ready so switching is instant.
    for (const pose of ["ready", "crouch", "prone"]) loadMini(name, pose, hd).catch(() => {});
  }).catch(() => { piece.miniKey = ""; toast(`${MINIS[name]}'s mini didn't load.`); });
}

function onMap(center, margin = 2) {
  if (!mapRect) return false;
  return Math.abs(center.x / dpi - mapRect.x) <= mapRect.w / 2 + margin && Math.abs(center.y / dpi - mapRect.z) <= mapRect.h / 2 + margin;
}

async function syncPieces() {
  const seen = new Set();
  for (const item of items) {
    if (item.id === mapId || item.attachedTo) continue;
    const prop = item.metadata[KEY.prop];
    const standee = !prop && item.type === "IMAGE" && PIECE_LAYERS.includes(item.layer);
    if (!(prop && PROPS[prop]) && !standee) continue;
    if (!item.visible && !seesAll()) continue; // hidden stays hidden
    const bounds = await boundsOf(item);
    if (!onMap(bounds.center)) continue;
    seen.add(item.id);
    let piece = pieces.get(item.id);
    const type = standee ? "standee" : prop;
    if (piece && piece.type !== type) { removePiece(piece); piece = null; }
    const isNew = !piece;
    if (isNew) piece = makePiece(item, type);
    piece.item = item;
    const x = bounds.center.x / dpi;
    const z = bounds.center.y / dpi;
    const pose = item.metadata[KEY.pose] || "ready";
    if (!isNew && piece.pose !== pose) { piece.wiggle = 0; play("wood"); }
    piece.pose = pose;
    if (standee) styleStandee(piece, item);
    else {
      piece.body.rotation.y = yawOf(item);
      const def = PROPS[prop];
      const sx = (item.width * item.scale.x) / dpi / def.w || 1;
      const sz = (item.height * item.scale.y) / dpi / def.h || 1;
      piece.body.scale.set(sx, Math.max(sx, sz), sz);
      piece.size = Math.max(0.3, Math.min(def.w * sx, def.h * sz));
      piece.flat = !!def.flat;
    }
    // A new saved facing replaces any live preview.
    const deg = degreesOf(piece);
    if (piece.deg !== deg) { piece.deg = deg; piece.turn = null; }
    // React only when the saved position changes, not on every scene update.
    const moved = piece.itemX === null || Math.hypot(x - piece.itemX, z - piece.itemZ) > 0.01;
    piece.itemX = x;
    piece.itemZ = z;
    if (moved && !piece.heldBy) {
      if (isNew) { piece.x = piece.tx = x; piece.z = piece.tz = z; }
      else if (Math.hypot(x - piece.tx, z - piece.tz) > 0.02) {
        piece.tx = x; piece.tz = z; piece.landing = true;
      }
    }
  }
  for (const piece of [...pieces.values()]) if (!seen.has(piece.id)) removePiece(piece);
  wanted.clear();
  for (const p of pieces.values()) if (p.type !== "standee") wanted.set(p.type, (wanted.get(p.type) ?? 0) + 1);
  for (const type of wanted.keys()) ensureMesh(type);
}

// ---------- smoke and darkness ----------
const zoneGroup = new THREE.Group();
scene.add(zoneGroup);
const puffGeometry = new THREE.IcosahedronGeometry(1, 1);
const domeGeometry = new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
const smokeMaterial = new THREE.MeshLambertMaterial({ color: "#c4c4c8", transparent: true, opacity: 0.42, depthWrite: false });
const darkPlayer = new THREE.MeshBasicMaterial({ color: "#050508", transparent: true, opacity: 0.97 });
const darkGM = new THREE.MeshBasicMaterial({ color: "#050508", transparent: true, opacity: 0.45, depthWrite: false });
let zoneKey = "";
let zoneAreas = [];

const inZone = (x, z) => zoneAreas.some((a) => insideZone({ x: x * dpi, y: z * dpi }, a.zone, a.bounds));

// Players never watch an enemy move about inside smoke or darkness, including
// while it's still being dragged, before Owlbear has hidden it.
function veiled(p) {
  return !seesAll() && p.type === "standee" && !!p.item.metadata[KEY.enemy]
    && p.item.metadata[KEY.auto] !== "revealed" && (inZone(p.x, p.z) || inZone(p.tx, p.tz));
}

function keepHeroVisible(p) {
  const covered = !p.item.metadata[KEY.enemy] && p.item.layer === "CHARACTER"
    && zoneAreas.some((a) => insideZone({ x: p.x * dpi, y: p.z * dpi }, a.zone, a.bounds));
  p.mini?.traverse((o) => o.layers.set(covered ? 1 : 0));
  const material = p.card.material;
  const transparent = covered || !p.item.visible;
  if (material.depthTest === !covered && material.transparent === transparent) return;
  material.depthTest = !covered;
  material.transparent = transparent;
  material.needsUpdate = true;
  p.card.renderOrder = covered ? 10 : 0;
}

async function syncZones() {
  const zones = items.filter((i) => i.metadata[KEY.zone] && (i.visible || seesAll()));
  const key = zones.map((z) => `${z.id}:${z.lastModified}:${z.metadata[KEY.zone]}`).join() + seesAll() + dpi + hd + groundVersion;
  if (key === zoneKey) return;
  zoneKey = key;
  const built = [];
  const areas = [];
  for (const zone of zones) {
    const b = await boundsOf(zone);
    areas.push({ zone, bounds: b });
    const x = b.center.x / dpi, z = b.center.y / dpi, rx = b.width / dpi / 2, rz = b.height / dpi / 2;
    const first = built.length, lift = terrain.at(x, z);
    if (zone.metadata[KEY.zone] === "darkness") {
      const round = zone.shapeType === "CIRCLE";
      const mesh = new THREE.Mesh(round ? domeGeometry : new THREE.BoxGeometry(2, 1, 2).translate(0, 0.5, 0), seesAll() ? darkGM : darkPlayer);
      mesh.position.set(x, 0, z);
      mesh.scale.set(rx, 2, rz);
      if (hd) {
        // For players: a blacked-out floor and a rounded heart under the churning edge.
        if (!seesAll()) {
          const heart = new THREE.Mesh(domeGeometry, darkPlayer);
          heart.position.set(x, 0, z);
          heart.scale.set(rx * 0.72, 1.35, rz * 0.72);
          const floor = new THREE.Mesh(round ? new THREE.CircleGeometry(0.94, 48) : new THREE.PlaneGeometry(1.88, 1.88), darkPlayer);
          floor.rotation.x = -Math.PI / 2;
          floor.position.set(x, 0.03, z);
          floor.scale.set(rx, rz, 1);
          floor.userData.own = true;
          built.push(floor, heart);
        }
        built.push(cloud(seesAll() ? "darknessGM" : "darkness", x, z, rx, rz, round));
      } else built.push(mesh);
    } else if (hd) {
      built.push(cloud("smoke", x, z, rx, rz, zone.shapeType === "CIRCLE"));
    } else {
      const count = Math.min(60, Math.max(6, Math.round(rx * rz * 2.5)));
      const puffs = new THREE.InstancedMesh(puffGeometry, smokeMaterial, count);
      const m = new THREE.Object3D();
      for (let i = 0; i < count; i++) {
        const r = Math.sqrt((i + 0.5) / count) * 0.85, a = i * 2.39996;
        const s = 0.55 + ((i * 7) % 5) * 0.08;
        m.position.set(x + Math.cos(a) * r * rx, 0.45 + ((i * 3) % 4) * 0.22, z + Math.sin(a) * r * rz);
        m.scale.setScalar(s);
        m.updateMatrix();
        puffs.setMatrixAt(i, m.matrix);
      }
      built.push(puffs);
    }
    for (const o of built.slice(first)) o.position.y += lift;
  }
  zoneAreas = areas;
  for (const old of zoneGroup.children) if (old.userData.own) old.geometry.dispose();
  zoneGroup.clear();
  if (built.length) zoneGroup.add(...built);
}

// ---------- spell templates ----------
const spells = spellLayer(scene, (x, z) => terrain.at(x, z));
let chosen = null;   // id of the selected template
let sliding = null;  // template being dragged or aimed

// Rings under everyone a template catches.
const caught = new THREE.InstancedMesh(
  new THREE.RingGeometry(0.56, 0.68, 40).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }), 128);
caught.frustumCulled = false;
caught.count = 0;
scene.add(caught);
const ringColor = new THREE.Color();

function markCaught() {
  let n = 0;
  for (const p of pieces.values()) {
    if (p.type !== "standee" || veiled(p)) continue;
    const hitBy = spells.all().filter((sp) => covers(sp, p.x, p.z)).at(-1);
    if (!hitBy || n >= 128) continue;
    dummy.position.set(p.x, (p.ground ?? 0) + 0.115, p.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(p.size);
    dummy.updateMatrix();
    caught.setMatrixAt(n, dummy.matrix);
    caught.setColorAt(n++, ringColor.set(SPELLS[hitBy.shape].color));
  }
  caught.count = n;
  caught.instanceMatrix.needsUpdate = true;
  if (caught.instanceColor) caught.instanceColor.needsUpdate = true;
}

function choose(id) {
  chosen = id;
  if (id) select(null);
  requestRender();
}

function updateAim() {
  const sp = spells.get(chosen);
  const handle = $("aim");
  handle.hidden = !sp || sp.shape === "sphere" || !canMove(sp.item, me) || !$("menu").hidden || !$("picker").hidden;
  if (handle.hidden) return;
  const a = THREE.MathUtils.degToRad(sp.rotation), r = reachOf(sp) + 0.55;
  hit.set(sp.x + Math.cos(a) * r, terrain.at(sp.x, sp.z) + 0.04, sp.z + Math.sin(a) * r).project(camera);
  // Long lines can reach past the window, so keep the handle on screen.
  const within = (v, max) => Math.max(24, Math.min(max - 24, v));
  handle.style.left = `${within(((hit.x + 1) / 2) * view.clientWidth, view.clientWidth)}px`;
  handle.style.top = `${within(((1 - hit.y) / 2) * view.clientHeight, view.clientHeight)}px`;
  handle.style.background = SPELLS[sp.shape].color;
}

async function castSpell(shape) {
  if (!mapRect) return toast("Send a map to 3D first.");
  const x = Math.round(controls.target.x * 2) / 2, z = Math.round(controls.target.z * 2) / 2;
  const item = buildTemplate(shape, x, z, dpi);
  try {
    await OBR.scene.items.addItems([item]);
    choose(item.id);
  } catch {
    toast("Owlbear didn't allow that. Your GM can let players draw.");
  }
}

function spellMenu(sp, event) {
  if (!canMove(sp.item, me)) return;
  const resize = (by) => () => OBR.scene.items.updateItems([sp.id], (drafts) => {
    for (const d of drafts) resizeDraft(d, sp.shape, Math.max(1, sp.size + by), dpi);
  }).catch(() => toast("Owlbear didn't allow that change."));
  openMenu([
    [`Bigger (${sp.size + 1})`, resize(1)],
    ...(sp.size > 1 ? [[`Smaller (${sp.size - 1})`, resize(-1)]] : []),
    [`Remove ${SPELLS[sp.shape].label.toLowerCase()}`, () => OBR.scene.items.deleteItems([sp.id]).catch(() => toast("Owlbear didn't allow that."))],
  ], event);
}

function sendSpell(sp) {
  OBR.broadcast.sendMessage(CHANNEL, { id: sp.id, phase: "spell", x: sp.x, z: sp.z, rot: sp.rotation }).catch(() => {});
}

// A press on a template: tap selects it, dragging the selected one moves it.
function pressSpell(sp, event) {
  const movable = chosen === sp.id && event.button === 0 && canMove(sp.item, me);
  controls.enabled = !movable;
  terrain.hit(raycaster.ray, hit);
  const dx = sp.x - hit.x, dz = sp.z - hit.z;
  const { clientX, clientY, button } = event;
  let moved = false, sent = 0;
  const move = (e) => {
    if (!e.isPrimary) return;
    if (!moved && Math.hypot(e.clientX - clientX, e.clientY - clientY) < 7) return;
    moved = true;
    if (!movable) return;
    sliding = sp.id;
    aim(e);
    if (!terrain.hit(raycaster.ray, hit)) return;
    sp.x = Math.round((hit.x + dx) * 2) / 2;
    sp.z = Math.round((hit.z + dz) * 2) / 2;
    spells.place(sp);
    if (performance.now() - sent > 90) { sendSpell(sp); sent = performance.now(); }
    requestRender();
  };
  const up = (e) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    controls.enabled = true;
    sliding = null;
    if (moved) { if (movable) { sendSpell(sp); saveSpell(sp); } return; }
    const now = performance.now();
    const double = lastTap.id === sp.id && now - lastTap.time < 400;
    lastTap = { id: double ? null : sp.id, time: now };
    choose(sp.id);
    if (button === 2 || double) spellMenu(sp, e);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

function saveSpell(sp) {
  const position = { x: sp.x * dpi, y: sp.z * dpi }, rotation = sp.rotation;
  OBR.scene.items.updateItems([sp.id], (drafts) => {
    for (const d of drafts) Object.assign(d, { position, rotation });
  }).catch(() => { sp.saved = ""; toast("Owlbear didn't allow that move."); sync(); });
}

$("aim").addEventListener("pointerdown", (event) => {
  const sp = spells.get(chosen);
  if (!sp) return;
  event.preventDefault();
  $("aim").setPointerCapture(event.pointerId);
  sliding = sp.id;
  let sent = 0;
  const move = (e) => {
    aim(e);
    if (!terrain.hit(raycaster.ray, hit)) return;
    sp.rotation = (Math.round(THREE.MathUtils.radToDeg(Math.atan2(hit.z - sp.z, hit.x - sp.x)) / 15) * 15 + 360) % 360;
    spells.place(sp);
    if (performance.now() - sent > 90) { sendSpell(sp); sent = performance.now(); }
    requestRender();
  };
  const up = () => {
    for (const [type, fn] of [["pointermove", move], ["pointerup", up], ["pointercancel", up]]) $("aim").removeEventListener(type, fn);
    sliding = null;
    sendSpell(sp);
    saveSpell(sp);
  };
  $("aim").addEventListener("pointermove", move);
  $("aim").addEventListener("pointerup", up);
  $("aim").addEventListener("pointercancel", up);
});

$("spells").onclick = (event) => {
  if (!$("menu").hidden) return hideMenu();
  $("picker").hidden = true;
  select(null);
  openMenu(Object.entries(SPELLS).map(([shape, { label }]) => [label, () => castSpell(shape)]), event);
  [...$("menu").children].forEach((button, i) => {
    button.style.borderLeft = `8px solid ${Object.values(SPELLS)[i].color}`;
  });
};

// ---------- linking a token to your character sheet ----------
let linking = null; // the chosen sheet, while waiting for a tap on a token

function setLinking(sheet) {
  linking = sheet;
  $("link").classList.toggle("on", !!sheet);
  $("link").textContent = sheet ? "Cancel link" : "Link token";
}

function linkTo(piece, sheet) {
  setLinking(null);
  if (!canMove(piece.item, me)) return toast("Owlbear doesn't let you change that token. Ask your GM.");
  OBR.scene.items.updateItems([piece.id], (drafts) => {
    for (const d of drafts) d.metadata[LINK_KEY] = { id: sheet.id, kind: "pc" };
  }).then(() => toast(`Linked to ${sheet.name}.`), () => toast("Owlbear didn't allow that change."));
}

function startLink(sheet) {
  // A token that's already selected is linked straight away.
  const piece = pieces.get(selected);
  if (piece?.type === "standee") return linkTo(piece, sheet);
  setLinking(sheet);
  toast(`Tap the token for ${sheet.name}.`);
}

$("link").onclick = async (event) => {
  if (linking) return setLinking(null);
  hideMenu();
  $("picker").hidden = true;
  const sheets = await mySheets(me.playerId);
  if (!sheets.length) return toast("No sheet of yours found. Open your DC20 character sheet in this room first.");
  if (sheets.length === 1) return startLink(sheets[0]);
  openMenu(sheets.map((sheet) => [sheet.name, () => startLink(sheet)]), event);
};

// ---------- health bars for linked tokens ----------
let health = new Map();
let healthRead = 0;
const bars = new Map(); // piece id -> element

async function loadHealth(meta) {
  const read = ++healthRead;
  const next = await readHealth(meta);
  if (read !== healthRead) return; // a newer change is already being read
  health = next;
  requestRender();
}

function updateBars() {
  const covered = !$("picker").hidden;
  const seen = new Set();
  for (const p of pieces.values()) {
    const h = p.type === "standee" && health.get(p.item.metadata[LINK_KEY]?.id);
    if (!h || covered || veiled(p)) continue;
    hit.set(p.x, (p.ground ?? 0) + p.size * 1.6, p.z).project(camera);
    if (hit.z > 1) continue;
    let bar = bars.get(p.id);
    if (!bar) {
      bar = document.createElement("div");
      bar.className = "health";
      bar.innerHTML = "<i></i><span></span>";
      view.append(bar);
      bars.set(p.id, bar);
    }
    seen.add(p.id);
    const part = Math.max(0, Math.min(1, h.hp / h.max));
    bar.style.left = `${((hit.x + 1) / 2) * view.clientWidth}px`;
    bar.style.top = `${((1 - hit.y) / 2) * view.clientHeight}px`;
    bar.firstChild.style.width = `${part * 100}%`;
    bar.firstChild.style.background = part > 0.5 ? "#2f9e52" : part > 0.25 ? "#c98a1b" : "#c0392b";
    bar.lastChild.textContent = `${h.hp}/${h.max}${h.temp > 0 ? ` +${h.temp}` : ""}`;
  }
  for (const [id, bar] of bars) {
    if (!seen.has(id)) { bar.remove(); bars.delete(id); }
  }
}

// ---------- new tokens ----------
const portrait = (id) => new URL(`./tokens/${id}.png`, import.meta.url).href;

async function addToken(id) {
  if (!mapRect) return toast("Send a map to 3D first.");
  const span = FOOTPRINT[id] ?? 1;
  let [x, z] = snap((placeAt ?? controls.target).x, (placeAt ?? controls.target).z, span, span);
  const taken = (ax, az) => [...pieces.values()].some((p) => !p.flat && Math.hypot(p.tx - ax, p.tz - az) < (p.size + span) * 0.45);
  const offsets = [];
  for (let i = -8; i <= 8; i++) for (let j = -8; j <= 8; j++) offsets.push([i, j]);
  offsets.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  const free = offsets.find(([i, j]) => onMap({ x: (x + i) * dpi, y: (z + j) * dpi }, 0) && !taken(x + i, z + j));
  if (free) { x += free[0]; z += free[1]; }
  const item = buildImage(
    { width: 384, height: 384, url: portrait(id), mime: "image/png" },
    { dpi: 384 / span, offset: { x: 192, y: 192 } }, // span squares wide
  )
    .position({ x: x * dpi, y: z * dpi }).layer("CHARACTER").name(MINIS[id])
    .metadata(isFoe(id) ? { [KEY.mini]: id, [KEY.enemy]: true } : { [KEY.mini]: id })
    .build();
  await OBR.scene.items.addItems([item]).catch(() => toast("Owlbear didn't allow that. Your GM can let players add characters."));
}

// Where the next piece goes: a spot picked on the board, else the middle of the view.
let placeAt = null;
const tokenMenu = (event) => openMenu(minisFor(me.role).map((id) => [MINIS[id], () => addToken(id), portrait(id)]), event);
$("token").onclick = (event) => {
  if (!$("menu").hidden) return hideMenu();
  $("picker").hidden = true;
  select(null);
  placeAt = null;
  tokenMenu(event);
};

// ---------- scene sync ----------
let syncing = false;
let syncAgain = false;
async function sync() {
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  try {
    do {
      syncAgain = false;
      const map = items.find((i) => i.id === mapId && i.type === "IMAGE" && (i.visible || seesAll()));
      await syncMap(map);
      await syncPieces();
      await syncZones();
      spells.sync(map ? items.filter((i) => i.visible || seesAll()) : [], dpi);
      if (chosen && sliding === null && !spells.get(chosen) && !items.some((i) => i.id === chosen)) chosen = null;
      showEmptyState(map);
    } while (syncAgain);
  } catch (error) {
    console.error(error);
    toast("Couldn't read the scene. Close and reopen the window.");
  } finally {
    syncing = false;
    requestRender();
  }
}

function showEmptyState(map) {
  const box = $("empty");
  box.hidden = !!map;
  if (map) return;
  const maps = me.role === "GM" ? items.filter((i) => i.layer === "MAP" && i.type === "IMAGE") : [];
  $("emptyText").textContent = me.role === "GM"
    ? "Right-click a map in Owlbear and pick Send to 3D, or choose one here."
    : "Waiting for the GM to send a map.";
  $("mapList").replaceChildren(...maps.map((m) => {
    const button = document.createElement("button");
    button.textContent = m.name || "Map";
    button.onclick = () => OBR.scene.setMetadata({ [KEY.map]: m.id });
    return button;
  }));
}

// ---------- animation ----------
const dummy = new THREE.Object3D();
const HOLD = 0.6; // how high a held piece rides: low enough to brush others

// Small standing things rock when bumped; floors, walls and big furniture don't.
const wobbles = (p) => !p.flat && p.size <= 1.5 && !p.item.locked && PROPS[p.type]?.cat !== "Walls and doors";

// A moving piece knocks the ones it runs into. Only looks: nothing is saved, and
// each screen works it out from the movement it already sees.
function bump() {
  for (const a of pieces.values()) {
    const speed = Math.hypot(a.vx, a.vz);
    if (a.flat || (!a.heldBy && !a.landing) || speed < 0.4) continue;
    for (const b of pieces.values()) {
      if (b === a || b.heldBy || !wobbles(b)) continue;
      const dx = b.x - a.x, dz = b.z - a.z;
      const gap = Math.hypot(dx, dz);
      if (gap >= (a.size + b.size) * 0.45) { a.touching.delete(b.id); continue; }
      if (a.touching.has(b.id)) continue; // one knock per contact
      a.touching.add(b.id);
      // Tip away from the blow: mostly outward, partly the way it was travelling.
      const nx = dx / (gap || 1) + a.vx / speed, nz = dz / (gap || 1) + a.vz / speed;
      const length = Math.hypot(nx, nz) || 1;
      const force = Math.min(8, 3.5 + speed) / Math.max(1, b.size);
      b.tvx += (nz / length) * force;
      b.tvz -= (nx / length) * force;
    }
  }
}

function animate(dt, now) {
  let active = false;
  bump();
  for (const p of pieces.values()) {
    if (p.heldBy && p.heldBy !== "me" && now - p.heldAt > 5000) { p.heldBy = null; p.landing = true; }
    const ease = 1 - Math.exp(-dt * 16);
    const px = p.x, pz = p.z;
    p.x += (p.tx - p.x) * ease;
    p.z += (p.tz - p.z) * ease;
    const liftTo = p.heldBy ? HOLD : p.landing && Math.hypot(p.tx - p.x, p.tz - p.z) > 0.3 ? HOLD * 0.75 : 0;
    p.lift += (liftTo - p.lift) * ease;
    p.vx = (p.x - px) / dt;
    p.vz = (p.z - pz) / dt;
    // A damped spring: lean with the movement, then swing back.
    const clamp = (v) => Math.max(-0.35, Math.min(0.35, v));
    const leanX = clamp(((p.z - pz) / dt) * 0.045);
    const leanZ = clamp((-(p.x - px) / dt) * 0.045);
    p.tvx += ((leanX - p.tiltX) * 130 - p.tvx * 9) * dt;
    p.tvz += ((leanZ - p.tiltZ) * 130 - p.tvz * 9) * dt;
    p.tiltX += p.tvx * dt;
    p.tiltZ += p.tvz * dt;
    if (p.landing && !p.heldBy && p.lift < 0.04 && Math.hypot(p.tx - p.x, p.tz - p.z) < 0.08) {
      p.landing = false;
      p.wiggle = 0;
      if (!veiled(p)) play(PROPS[p.type]?.sound ?? "wood");
    }
    let shake = 0, squash = 1;
    if (p.wiggle >= 0) {
      p.wiggle += dt;
      shake = Math.sin(p.wiggle * 40) * 0.13 * Math.exp(-p.wiggle * 9);
      squash = 1 - 0.1 * Math.exp(-p.wiggle * 14);
      if (p.wiggle > 0.5) p.wiggle = -1;
    }
    const floor = floorUnder(p.x, p.z, p.size);
    p.ground = p.ground === undefined || Math.abs(floor - p.ground) < 0.003 ? floor : p.ground + (floor - p.ground) * ease;
    const busy = p.ground !== floor || p.heldBy || p.landing || p.wiggle >= 0 || Math.abs(p.tx - p.x) + Math.abs(p.tz - p.z) > 0.002
      || p.lift > 0.002 || Math.abs(p.tiltX) + Math.abs(p.tiltZ) + Math.abs(p.tvx) + Math.abs(p.tvz) > 0.004;
    if (!busy) { p.x = p.tx; p.z = p.tz; p.lift = p.tiltX = p.tiltZ = p.tvx = p.tvz = 0; }
    else active = true;
    // Raise by however far the edge of the base would dip when tipped.
    const clearance = p.size * 0.5 * (Math.sin(Math.abs(p.tiltX)) + Math.sin(Math.abs(p.tiltZ + shake)));
    p.holder.position.set(p.x, p.ground + p.lift + clearance, p.z);
    p.holder.rotation.set(p.tiltX, 0, p.tiltZ + shake);
    p.holder.scale.set(1, squash, 1);
  }
  return active;
}

function placeInstances() {
  for (const mesh of Object.values(propMeshes)) { mesh.count = 0; mesh.userData.ids.length = 0; }
  let s = 0;
  for (const p of pieces.values()) {
    const mesh = propMeshes[p.type];
    if (mesh) {
      if (mesh.count < mesh.instanceMatrix.count) {
        p.body.rotation.y = facing(p);
        p.holder.updateMatrixWorld(true);
        mesh.userData.ids[mesh.count] = p.id;
        mesh.setMatrixAt(mesh.count++, p.body.matrixWorld);
      }
    } else if (p.type === "standee") {
      // Turn standees to face the camera.
      p.holder.getWorldPosition(dummy.position);
      // Flat art turns to face the camera; a mini keeps its own facing.
      p.body.rotation.y = p.mini ? facing(p) : Math.atan2(camera.position.x - p.x, camera.position.z - p.z);
      keepHeroVisible(p);
      p.holder.visible = !veiled(p);
    }
    dummy.position.set(p.x, (p.ground ?? 0) + 0.03, p.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(veiled(p) || p.flat && p.lift < 0.01 ? 0 : p.size * Math.max(0.5, 1 - p.lift * 0.35));
    dummy.updateMatrix();
    shadows.setMatrixAt(s++, dummy.matrix);
  }
  shadows.count = s;
  shadows.instanceMatrix.needsUpdate = true;
  for (const mesh of Object.values(propMeshes)) {
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }
}

let stats = false;
let drift = 0;
function render(now) {
  frame = 0;
  fxTime.value = now / 1000;
  const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
  last = now;
  const started = performance.now();
  const active = animate(dt, now);
  placeInstances();
  markCaught();
  renderer.render(scene, camera);
  if (zoneAreas.length && [...pieces.values()].some((p) => p.mini)) {
    const { background } = scene;
    scene.background = null;
    renderer.autoClear = false;
    renderer.clearDepth();
    camera.layers.set(1);
    renderer.render(scene, camera);
    camera.layers.set(0);
    renderer.autoClear = true;
    scene.background = background;
  }
  updateLabel();
  updateTurner();
  updateAim();
  updateBars();
  if (stats) {
    const info = renderer.info.render;
    $("stats").textContent = `${info.calls} draw calls · ${info.triangles} triangles · ${(performance.now() - started).toFixed(1)} ms`;
  }
  if (active) requestRender();
  else last = 0;
  // Drifting clouds redraw at about 30 frames a second, only while one is out.
  if (hd && zoneAreas.length && !drift) drift = setTimeout(() => { drift = 0; requestRender(); }, 33);
}

// ---------- turning ----------
let selected = null; // id of the tapped piece that shows its turn arrow
let turning = null;  // {id, deg, sent} while the handle is dragged

const degreesOf = (p) => ((p.item.rotation || 0) + (p.type === "standee" ? p.item.metadata[KEY.face] || 0 : 0)) % 360;
function facing(p) { return p.turn ?? -THREE.MathUtils.degToRad(degreesOf(p)); }
const canTurn = (p) => !!p && !p.item.locked && canMove(p.item, me) && (p.type !== "standee" || !!p.mini);

const marker = new THREE.Group();
const markerMaterial = new THREE.MeshBasicMaterial({ color: "#ffd45a", transparent: true, depthTest: false, side: THREE.DoubleSide });
const ring = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 48).rotateX(-Math.PI / 2), markerMaterial);
const head = new THREE.Mesh(new THREE.BufferGeometry().setAttribute("position",
  new THREE.Float32BufferAttribute([-0.22, 0, 0, 0.22, 0, 0, 0, 0, 0.34], 3)), markerMaterial);
marker.add(ring, head);
marker.visible = false;
ring.renderOrder = head.renderOrder = 20;
scene.add(marker);

function reach(p) {
  const def = PROPS[p.type];
  return (def ? Math.max(def.w * p.body.scale.x, def.h * p.body.scale.z) : p.size) * 0.5 + 0.08;
}

function updateTurner() {
  const p = pieces.get(selected);
  const show = canTurn(p) && !p.heldBy;
  const handle = $("turn");
  const was = marker.visible;
  marker.visible = show;
  handle.hidden = !show || !$("menu").hidden || !$("picker").hidden;
  if (was !== show) requestRender();
  if (!show) return;
  const yaw = facing(p), r = reach(p);
  marker.position.set(p.x, (p.ground ?? 0) + 0.04, p.z);
  marker.rotation.y = yaw;
  ring.scale.setScalar(r);
  head.position.set(0, 0, r);
  hit.set(p.x + Math.sin(yaw) * (r + 0.62), (p.ground ?? 0) + 0.04, p.z + Math.cos(yaw) * (r + 0.62)).project(camera);
  handle.style.left = `${((hit.x + 1) / 2) * view.clientWidth}px`;
  handle.style.top = `${((1 - hit.y) / 2) * view.clientHeight}px`;
}

function select(id) {
  if (selected === id) return;
  selected = id;
  requestRender();
}

function setFacing(piece, degrees) {
  const deg = ((degrees % 360) + 360) % 360;
  piece.turn = -THREE.MathUtils.degToRad(deg);
  requestRender();
  return OBR.scene.items.updateItems([piece.id], (drafts) => {
    for (const d of drafts) {
      if (piece.type === "standee") {
        d.metadata[KEY.face] = (deg - (d.rotation || 0) + 360) % 360;
        continue;
      }
      // Turn around the middle of the piece, wherever its anchor point is.
      const by = THREE.MathUtils.degToRad(deg - d.rotation);
      const cx = piece.itemX * dpi, cy = piece.itemZ * dpi;
      const x = d.position.x - cx, y = d.position.y - cy;
      d.position = { x: cx + x * Math.cos(by) - y * Math.sin(by), y: cy + x * Math.sin(by) + y * Math.cos(by) };
      d.rotation = deg;
    }
  }).catch(() => { piece.turn = null; toast("Owlbear didn't allow that turn."); requestRender(); });
}

$("turn").addEventListener("pointerdown", (event) => {
  const p = pieces.get(selected);
  if (!canTurn(p)) return;
  event.preventDefault();
  $("turn").setPointerCapture(event.pointerId);
  turning = { id: p.id, deg: null, sent: 0 };
});
$("turn").addEventListener("pointermove", (event) => {
  const p = turning && pieces.get(turning.id);
  if (!p) return;
  aim(event);
  if (!terrain.hit(raycaster.ray, hit)) return;
  const yaw = Math.atan2(hit.x - p.x, hit.z - p.z);
  turning.deg = ((Math.round(-THREE.MathUtils.radToDeg(yaw) / 15) * 15) + 360) % 360;
  p.turn = -THREE.MathUtils.degToRad(turning.deg);
  if (performance.now() - turning.sent > 90) {
    OBR.broadcast.sendMessage(CHANNEL, { id: p.id, phase: "turn", deg: turning.deg }).catch(() => {});
    turning.sent = performance.now();
  }
  requestRender();
});
for (const type of ["pointerup", "pointercancel"]) {
  $("turn").addEventListener(type, () => {
    const done = turning;
    turning = null;
    const p = done && pieces.get(done.id);
    if (!p || done.deg === null) return;
    OBR.broadcast.sendMessage(CHANNEL, { id: p.id, phase: "turn", deg: done.deg }).catch(() => {});
    setFacing(p, done.deg);
  });
}

// ---------- picking, dragging, menus ----------
const raycaster = new THREE.Raycaster();
raycaster.layers.enable(1);
const pointer = new THREE.Vector2();
const hit = new THREE.Vector3();
let drag = null;
let lastTap = { id: null, time: 0 };

function aim(event) {
  const r = renderer.domElement.getBoundingClientRect();
  pointer.set(((event.clientX - r.left) / r.width) * 2 - 1, -((event.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
}
function pick(event) {
  aim(event);
  const targets = [...Object.values(propMeshes), ...[...pieces.values()].filter((p) => p.type === "standee").map((p) => p.holder)];
  const [first] = raycaster.intersectObjects(targets, true);
  if (!first) return null;
  if (first.object.isInstancedMesh) return pieces.get(first.object.userData.ids[first.instanceId]) ?? null;
  let o = first.object;
  while (o && !o.userData.id) o = o.parent;
  return pieces.get(o?.userData.id) ?? null;
}

// Capture phase on the parent, so this runs before the camera controls.
view.addEventListener("pointerdown", (event) => {
  unlock();
  if (event.target !== renderer.domElement) return; // menu and message buttons
  hideMenu();
  if (sculpt.on) return sculptDown(event);
  if (!event.isPrimary) { if (drag && !drag.moving) drag = null; return; }
  const piece = pick(event);
  if (linking && piece?.type === "standee") return linkTo(piece, linking);
  if (!piece) {
    const sp = spells.pick(raycaster);
    if (sp) return pressSpell(sp, event);
    if (chosen) choose(null);
    // A tap on empty ground puts the arrow away; a camera drag leaves it.
    const { clientX, clientY, button } = event;
    window.addEventListener("pointerup", (up) => {
      if (Math.hypot(up.clientX - clientX, up.clientY - clientY) < 7) tapGround(up, button);
    }, { once: true });
    return;
  }
  if (chosen) choose(null);
  controls.enabled = !!piece.item.locked;
  terrain.hit(raycaster.ray, hit);
  drag = {
    piece, button: event.button, startX: event.clientX, startY: event.clientY, moving: false,
    dx: piece.x - hit.x, dz: piece.z - hit.z, sent: 0, fromX: piece.x, fromZ: piece.z, spaces: null,
  };
}, { capture: true });

window.addEventListener("pointermove", (event) => {
  if (!drag || !event.isPrimary || drag.button !== 0) return;
  const { piece } = drag;
  if (!drag.moving) {
    if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 7) return;
    if (piece.item.locked) { drag = null; return; }
    if (piece.heldBy || !canMove(piece.item, me)) { toast("You can't move that piece."); drag = null; controls.enabled = true; return; }
    drag.moving = true;
    piece.heldBy = "me";
    play("pickup");
    send(piece, "start");
  }
  aim(event);
  if (!terrain.hit(raycaster.ray, hit)) return;
  piece.tx = hit.x + drag.dx;
  piece.tz = hit.z + drag.dz;
  drag.lastX = event.clientX;
  drag.lastY = event.clientY;
  if (performance.now() - drag.sent > 90) { send(piece, "move"); measure(); drag.sent = performance.now(); }
  updateLabel();
  requestRender();
});

window.addEventListener("pointerup", (event) => {
  if (!event.isPrimary) return;
  controls.enabled = true;
  if (!drag) return;
  const { piece, moving, button } = drag;
  if (moving) return endDrag(false);
  drag = null;
  if (button === 2) { select(null); return showMenu(piece, event); }
  const now = performance.now();
  if (lastTap.id === piece.id && now - lastTap.time < 400) { select(null); showMenu(piece, event); lastTap.id = null; }
  else { lastTap = { id: piece.id, time: now }; select(piece.id); }
});
window.addEventListener("pointercancel", () => { controls.enabled = true; if (drag?.moving) endDrag(true); drag = null; });
view.addEventListener("contextmenu", (event) => event.preventDefault());

function send(piece, phase, x = piece.tx, z = piece.tz) {
  OBR.broadcast.sendMessage(CHANNEL, { id: piece.id, phase, x, z }).catch(() => {});
}

function footprint(item, def) {
  const w = (item.width * item.scale.x) / dpi || def.w;
  const h = (item.height * item.scale.y) / dpi || def.h;
  return Math.round((item.rotation || 0) / 90) % 2 ? [h, w] : [w, h];
}
function snapPiece(piece, x, z) {
  const def = PROPS[piece.type];
  if (!def) return snap(x, z, piece.size);
  return snap(x, z, ...footprint(piece.item, def), def.fine);
}

async function measure() {
  const d = drag;
  if (!d) return;
  const [x, z] = gridType === "SQUARE" ? snapPiece(d.piece, d.piece.tx, d.piece.tz) : [d.piece.tx, d.piece.tz];
  const spaces = await OBR.scene.grid.getDistance({ x: d.fromX * dpi, y: d.fromZ * dpi }, { x: x * dpi, y: z * dpi });
  if (drag !== d) return;
  d.spaces = Math.round(spaces * 10) / 10;
  updateLabel();
}

function updateLabel() {
  const label = $("distance");
  label.hidden = !(drag?.moving && drag.spaces !== null);
  if (label.hidden) return;
  const each = gridScale?.parsed;
  const extra = each?.unit ? ` · ${Math.round(drag.spaces * each.multiplier * 100) / 100} ${each.unit}` : "";
  const climb = Math.round((floorUnder(drag.piece.tx, drag.piece.tz, drag.piece.size) - floorUnder(drag.fromX, drag.fromZ, drag.piece.size)) * (each?.multiplier ?? 5));
  const height = climb ? ` · ${climb > 0 ? "up" : "down"} ${Math.abs(climb)} ${each?.unit || "ft"}` : "";
  label.textContent = `${drag.spaces} ${drag.spaces === 1 ? "space" : "spaces"}${extra}${height}`;
  const r = view.getBoundingClientRect();
  label.style.left = `${drag.lastX - r.left}px`;
  label.style.top = `${drag.lastY - r.top - 48}px`;
}

async function endDrag(cancelled) {
  const d = drag;
  drag = null;
  controls.enabled = true;
  if (!d?.moving) return;
  const { piece } = d;
  let [x, z] = [piece.tx, piece.tz];
  if (cancelled) [x, z] = [piece.itemX, piece.itemZ];
  else if (gridType === "SQUARE") [x, z] = snapPiece(piece, x, z);
  piece.tx = x;
  piece.tz = z;
  piece.heldBy = null;
  piece.landing = true;
  send(piece, "end", x, z);
  updateLabel();
  requestRender();
  const dx = (x - piece.itemX) * dpi;
  const dy = (z - piece.itemZ) * dpi;
  if (cancelled || (!dx && !dy) || !pieces.has(piece.id)) return;
  try {
    await OBR.scene.items.updateItems([piece.id], (drafts) => {
      for (const item of drafts) {
        item.position = { x: item.position.x + dx, y: item.position.y + dy };
        // Hide an enemy in the same change that moves it into smoke or darkness,
        // so nobody sees where it lands.
        if (me.role === "GM" && item.metadata[KEY.enemy] && inZone(x, z)) {
          const step = autoHideStep(item, true);
          if (step) { item.visible = step.visible; item.metadata[KEY.auto] = step.state; }
        }
      }
    });
  } catch {
    piece.tx = piece.itemX;
    piece.tz = piece.itemZ;
    toast("Owlbear didn't allow that move.");
    requestRender();
  }
}

function onDragMessage({ data, connectionId }) {
  if (data?.phase === "spell") {
    const sp = spells.get(data.id);
    if (sp && sliding !== sp.id && [data.x, data.z, data.rot].every(Number.isFinite)) {
      Object.assign(sp, { x: data.x, z: data.z, rotation: data.rot });
      spells.place(sp);
      requestRender();
    }
    return;
  }
  const piece = pieces.get(data?.id);
  if (piece && data.phase === "turn") {
    if (Number.isFinite(data.deg) && turning?.id !== piece.id) { piece.turn = -THREE.MathUtils.degToRad(data.deg); requestRender(); }
    return;
  }
  if (!piece || piece.heldBy === "me" || !Number.isFinite(data.x) || !Number.isFinite(data.z)) return;
  if (piece.heldBy && piece.heldBy !== connectionId) return;
  piece.tx = data.x;
  piece.tz = data.z;
  if (data.phase === "end") { piece.heldBy = null; piece.landing = true; }
  else { piece.heldBy = connectionId; piece.heldAt = performance.now(); }
  requestRender();
}

function update(piece, change) {
  return OBR.scene.items.updateItems([piece.id], (drafts) => { for (const d of drafts) change(d); })
    .catch(() => toast("Owlbear didn't allow that change."));
}

function showMenu(piece, event) {
  const entries = [];
  const allowed = canMove(piece.item, me);
  if (piece.type === "standee") {
    if (allowed) {
      const poses = [["ready", "Ready to fight"], ["crouch", "Crouch"], ["prone", "Prone"]];
      for (const [pose, label] of ONE_POSE.has(miniFor(piece.item)) ? poses.filter(([id]) => id !== "crouch") : poses) {
        entries.push([`${piece.pose === pose ? "● " : ""}${label}`, () => update(piece, (d) => {
          if (pose === "ready") delete d.metadata[KEY.pose];
          else d.metadata[KEY.pose] = pose;
        })]);
      }
    }
    if (allowed && piece.item.layer === "CHARACTER") {
      const current = miniFor(piece.item);
      const choices = minisFor(me.role);
      // A player can't restyle a token that's wearing one of the GM's models.
      if (me.role === "GM" || !current || choices.includes(current)) entries.push(["Choose mini…", () => openMenu([...choices.map((id) => [id, MINIS[id]]), ["none", "Flat art"]].map(([id, label]) => [
        `${(current ?? "none") === id ? "● " : ""}${label}`,
        () => update(piece, (d) => { d.metadata[KEY.mini] = id; }),
      ]), event)]);
    }
    if (me.role === "GM" && piece.item.layer === "CHARACTER") {
      const enemy = !!piece.item.metadata[KEY.enemy];
      entries.push([enemy ? "Unmark enemy" : "Mark as enemy", () => update(piece, (d) => {
        if (enemy) d.metadata[KEY.enemy] = false;
        else d.metadata[KEY.enemy] = true;
      })]);
    }
  } else {
    if (allowed) entries.push(["Turn", () => setFacing(piece, degreesOf(piece) + 90)]);
    const grow = (factor) => update(piece, (d) => {
      // Resize around the middle of the piece.
      const cx = piece.itemX * dpi, cy = piece.itemZ * dpi;
      d.position = { x: cx + (d.position.x - cx) * factor, y: cy + (d.position.y - cy) * factor };
      d.scale = { x: d.scale.x * factor, y: d.scale.y * factor };
    });
    if (allowed) entries.push(["Bigger", () => grow(1.25)], ["Smaller", () => grow(0.8)]);
    if (me.role === "GM") entries.push([piece.item.locked ? "Unlock" : "Lock in place", () => update(piece, (d) => { d.locked = !d.locked; })]);
    if (me.role === "GM") entries.push(["Remove", () => OBR.scene.items.deleteItems([piece.id])]);
  }
  entries.push(...zoneEntries(piece.x, piece.z, !!piece.flat));
  if (piece.type === "standee" && canDelete(piece.item, me)) {
    // Ask a second time so a stray tap can't remove a token.
    entries.push(["Delete token", () => openMenu([
      [`Yes, delete ${piece.item.name || "this token"}`, () => OBR.scene.items.deleteItems([piece.id]).catch(() => toast("Owlbear didn't allow that."))],
      ["Cancel", () => {}],
    ], event)]);
  }
  if (entries.length) openMenu(entries, event);
}
function openMenu(entries, event) {
  const menu = $("menu");
  menu.replaceChildren(...entries.map(([label, run, icon]) => {
    const button = document.createElement("button");
    button.textContent = label;
    if (icon) {
      const img = document.createElement("img");
      img.src = icon;
      img.alt = "";
      button.prepend(img);
    }
    button.onclick = () => { hideMenu(); run(); };
    return button;
  }));
  menu.hidden = false;
  const r = view.getBoundingClientRect();
  menu.style.left = `${Math.min(event.clientX - r.left, r.width - menu.offsetWidth - 4)}px`;
  menu.style.top = `${Math.max(4, Math.min(event.clientY - r.top, r.height - menu.offsetHeight - 4))}px`;
}
function hideMenu() { $("menu").hidden = true; }

// ---------- smoke and darkness from the 3D view (GM) ----------
async function addZone(kind, x, z) {
  const { label, color, opacity } = ZONES[kind];
  const shape = buildShape()
    .shapeType("CIRCLE").width(4 * dpi).height(4 * dpi)
    .position({ x: Math.round(x * 2) / 2 * dpi, y: Math.round(z * 2) / 2 * dpi })
    .layer("DRAWING").name(label).metadata({ [KEY.zone]: kind })
    .fillColor(color).fillOpacity(opacity).strokeColor(color).strokeWidth(3)
    .build();
  await OBR.scene.items.addItems([shape]).catch(() => toast(`Couldn't add ${label.toLowerCase()}.`));
}

function resizeZone({ zone, bounds }, factor) {
  const { x: cx, y: cy } = bounds.center;
  OBR.scene.items.updateItems([zone.id], (drafts) => {
    for (const d of drafts) {
      d.position = { x: cx + (d.position.x - cx) * factor, y: cy + (d.position.y - cy) * factor };
      d.scale = { x: d.scale.x * factor, y: d.scale.y * factor };
    }
  }).catch(() => toast("Owlbear didn't allow that change."));
}

// Menu entries for the smoke or darkness at a spot, measured in grid squares.
function zoneEntries(x, z, canAdd) {
  if (me.role !== "GM") return [];
  const entries = [];
  const here = zoneAreas.filter((a) => insideZone({ x: x * dpi, y: z * dpi }, a.zone, a.bounds)).at(-1);
  if (here) {
    const name = ZONES[here.zone.metadata[KEY.zone]]?.label.toLowerCase() ?? "effect";
    entries.push([`Remove ${name}`, () => OBR.scene.items.deleteItems([here.zone.id])],
      [`Bigger ${name}`, () => resizeZone(here, 1.5)], [`Smaller ${name}`, () => resizeZone(here, 1 / 1.5)]);
  }
  if (canAdd) for (const [kind, { label }] of Object.entries(ZONES)) entries.push([`Add ${label.toLowerCase()}`, () => addZone(kind, x, z)]);
  return entries;
}

// Right-click or double tap on the board itself.
let groundTap = { time: 0, x: 0, y: 0 };
function tapGround(event, button) {
  select(null);
  if (!mapRect) return;
  const now = performance.now();
  const double = now - groundTap.time < 400 && Math.hypot(event.clientX - groundTap.x, event.clientY - groundTap.y) < 30;
  groundTap = { time: button === 0 && !double ? now : 0, x: event.clientX, y: event.clientY };
  if (button !== 2 && !double) return;
  aim(event);
  const spot = new THREE.Vector3();
  if (!terrain.hit(raycaster.ray, spot) || !onMap({ x: spot.x * dpi, y: spot.z * dpi }, 0)) return;
  const entries = [["Add token", () => { placeAt = spot; tokenMenu(event); }]];
  if (me.role === "GM") entries.push(["Add prop", () => { placeAt = spot; $("picker").hidden = false; }]);
  openMenu([...entries, ...zoneEntries(spot.x, spot.z, true)], event);
}

// ---------- add props (GM) ----------
const FILL = { "Walls and doors": "#8e8a82", Graveyard: "#8e8a82", "Floors and stairs": "#9a8f80", Outdoors: "#6b7f4a" };
async function addProp(type) {
  if (!mapRect) return toast("Send a map to 3D first.");
  const def = PROPS[type];
  let [x, z] = snap((placeAt ?? controls.target).x, (placeAt ?? controls.target).z, def.w, def.h, def.fine);
  // Take the nearest free spot on the map. Floors go where you are looking.
  const taken = (ax, az) => [...pieces.values()].some((p) => !p.flat && Math.hypot(p.tx - ax, p.tz - az) < Math.max(0.4, (p.size + Math.max(def.w, def.h)) * 0.5));
  const offsets = [];
  for (let i = -8; i <= 8; i++) for (let j = -8; j <= 8; j++) offsets.push([i, j]);
  offsets.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  const free = !def.flat && offsets.find(([i, j]) => onMap({ x: (x + i) * dpi, y: (z + j) * dpi }, 0) && !taken(x + i, z + j));
  if (free) { x += free[0]; z += free[1]; }
  const w = def.w * dpi, h = def.h * dpi;
  const shape = buildShape()
    .shapeType(def.round ? "CIRCLE" : "RECTANGLE").width(w).height(h)
    .position({ x: x * dpi - (def.round ? 0 : w / 2), y: z * dpi - (def.round ? 0 : h / 2) })
    .layer("PROP").name(def.label).metadata({ [KEY.prop]: type })
    .fillColor(FILL[def.cat] ?? "#8a5a2e").fillOpacity(def.flat ? 0.5 : 1)
    .strokeColor("#2b2b2b").strokeWidth(3)
    .build();
  await OBR.scene.items.addItems([shape]).catch(() => toast("Couldn't add that prop."));
}

// The picker: search and categories over small pictures.
let category = "All";
function fillPicker() {
  const text = $("search").value.trim().toLowerCase();
  const matches = catalog.filter((d) => (category === "All" || d.cat === category)
    && (!text || `${d.label} ${d.cat}`.toLowerCase().includes(text)));
  $("props").replaceChildren(...matches.map((def) => {
    const button = document.createElement("button");
    button.dataset.id = def.id;
    const img = document.createElement("img");
    img.loading = "lazy";
    img.alt = "";
    img.src = thumbUrl(def);
    const name = document.createElement("span");
    name.textContent = def.label;
    button.append(img, name);
    button.onclick = () => { $("picker").hidden = true; addProp(def.id); };
    return button;
  }));
  for (const chip of $("categories").children) chip.classList.toggle("on", chip.textContent === category);
}
function buildPicker() {
  $("categories").replaceChildren(...["All", ...new Set(catalog.map((d) => d.cat))].map((name) => {
    const chip = document.createElement("button");
    chip.textContent = name;
    chip.onclick = () => { category = name; fillPicker(); $("props").scrollTop = 0; };
    return chip;
  }));
  fillPicker();
}
$("add").onclick = () => { hideMenu(); select(null); placeAt = null; $("picker").hidden = !$("picker").hidden; };
$("closePicker").onclick = () => { $("picker").hidden = true; };
$("search").oninput = () => fillPicker();

// ---------- terrain painting (GM) ----------
const sculpt = { on: false, stroking: false, tool: "raise", undo: [], last: 0 };
const brush = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: "#ffd45a", depthTest: false, transparent: true }));
brush.visible = false;
brush.renderOrder = 30;
brush.frustumCulled = false;
scene.add(brush);
const orbit = { mouse: { ...controls.mouseButtons }, touch: { ...controls.touches } };

function sculptMode(on) {
  if (on === sculpt.on) return;
  if (on && !mapRect) return toast("Send a map to 3D first.");
  sculpt.on = on;
  $("sculpt").hidden = !on;
  $("terrain").classList.toggle("on", on);
  // While painting, the left button and a single finger belong to the brush.
  controls.mouseButtons = on ? { LEFT: -1, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE } : { ...orbit.mouse };
  controls.touches = on ? { ONE: -1, TWO: THREE.TOUCH.DOLLY_ROTATE } : { ...orbit.touch };
  controls.enabled = true;
  if (on) { select(null); choose(null); $("picker").hidden = true; }
  else { brush.visible = false; sculpt.undo.length = 0; }
  requestRender();
}

function showBrush(x, z) {
  const radius = Number($("brush").value);
  brush.geometry.setFromPoints(Array.from({ length: 64 }, (_, i) => {
    const a = (i / 64) * Math.PI * 2, px = x + Math.cos(a) * radius, pz = z + Math.sin(a) * radius;
    return new THREE.Vector3(px, terrain.at(px, pz) + 0.06, pz);
  }));
  brush.visible = true;
  requestRender();
}

function dab(event) {
  aim(event);
  if (!terrain.hit(raycaster.ray, hit)) return;
  const { x, z } = hit;
  const target = sculpt.tool === "raise" ? Number($("level").value) : sculpt.tool === "flat" ? 0 : null;
  terrain.paint(x, z, Number($("brush").value), target, $("edge").value === "slope");
  shapeGround();
  showBrush(x, z);
}

function sculptDown(event) {
  if (!event.isPrimary) return sculptStop(true); // a second finger means the camera
  if (event.button !== 0 || !mapRect) return;
  sculpt.stroking = true;
  terrain.begin();
  dab(event);
}

function sculptStop(cancel) {
  if (!sculpt.stroking) return;
  sculpt.stroking = false;
  const before = terrain.end();
  if (cancel) { terrain.restore(before); return shapeGround(); }
  sculpt.undo.push(before);
  if (sculpt.undo.length > 20) sculpt.undo.shift();
  saveTerrain();
}

function saveTerrain() {
  const value = terrain.save();
  sceneMeta = { ...sceneMeta, [terrainKey()]: value };
  shapeGround();
  OBR.scene.setMetadata({ [terrainKey()]: value }).catch(() => toast("Owlbear couldn't save the terrain."));
}

window.addEventListener("pointermove", (event) => {
  if (!sculpt.on || !event.isPrimary) return;
  if (sculpt.stroking) {
    if (performance.now() - sculpt.last < 30) return;
    sculpt.last = performance.now();
    return dab(event);
  }
  if (event.target !== renderer.domElement) return;
  aim(event);
  if (terrain.hit(raycaster.ray, hit)) showBrush(hit.x, hit.z);
});
window.addEventListener("pointerup", (event) => { if (event.isPrimary) sculptStop(false); });
window.addEventListener("pointercancel", () => sculptStop(true));

$("terrain").onclick = () => { hideMenu(); sculptMode(!sculpt.on); };
for (const tool of ["raise", "flat", "smooth"]) {
  $(`tool-${tool}`).onclick = () => {
    sculpt.tool = tool;
    for (const other of ["raise", "flat", "smooth"]) $(`tool-${other}`).classList.toggle("on", other === tool);
  };
}
$("undo").onclick = () => {
  const previous = sculpt.undo.pop();
  if (!previous) return toast("Nothing to undo.");
  terrain.restore(previous);
  saveTerrain();
};
$("clearTerrain").onclick = (event) => openMenu([
  ["Yes, flatten the whole map", () => { sculpt.undo.push((terrain.begin(), terrain.end())); terrain.clear(); saveTerrain(); }],
  ["Cancel", () => {}],
], event);
$("topView").onclick = () => {
  const d = camera.position.distanceTo(controls.target);
  camera.position.set(controls.target.x, controls.target.y + d, controls.target.z + d * 0.01);
  controls.update();
};
$("done").onclick = () => sculptMode(false);

// ---------- toolbar ----------
let toastTimer = 0;
function toast(text) {
  const box = $("toast");
  box.textContent = text;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 3500);
}
async function setSize(value) {
  const [width, height] = value.split("x").map(Number);
  await OBR.action.setWidth(width);
  await OBR.action.setHeight(height);
}
function label() {
  $("grid").textContent = showGrid ? "Grid: on" : "Grid: off";
  $("mute").textContent = sound.muted ? "Sound: off" : "Sound: on";
  $("quality").textContent = hd ? "Detail: high" : "Detail: low";
}
sound.muted = store.get("muted", false);
$("size").value = store.get("size", "600x500");
$("grid").onclick = () => {
  showGrid = !showGrid;
  store.set("grid", showGrid);
  buildGrid(); label(); requestRender();
  if (showGrid && gridType !== "SQUARE") toast("The 3D view only draws square grids. This scene uses another grid type.");
};
$("mute").onclick = () => { sound.muted = !sound.muted; store.set("muted", sound.muted); label(); unlock(); };
$("quality").onclick = () => { hd = !hd; store.set("hd", hd); label(); resize(); sync(); };
$("peek").onclick = () => {
  peek = !peek;
  $("peek").textContent = peek ? "Player view: on" : "Player view: off";
  $("peek").classList.toggle("on", peek);
  sync();
};
$("reset").onclick = () => resetView(true);
$("statsButton").onclick = () => { stats = !stats; $("stats").hidden = !stats; requestRender(); };
$("size").onchange = (e) => { store.set("size", e.target.value); setSize(e.target.value); };
label();

// ---------- connect to Owlbear ----------
let unsubscribe = [];
async function openScene(ready) {
  unsubscribe.forEach((off) => off());
  unsubscribe = [];
  items = [];
  mapId = null;
  selected = null;
  chosen = null;
  if (!ready) return sync();
  const grid = OBR.scene.grid;
  [dpi, gridType, gridScale] = await Promise.all([grid.getDpi(), grid.getType(), grid.getScale()]);
  unsubscribe = [
    OBR.scene.items.onChange((next) => { items = next; sync(); }),
    OBR.scene.onMetadataChange((meta) => { sceneMeta = meta; mapId = meta[KEY.map] ?? null; sync(); }),
    grid.onChange((g) => { dpi = g.dpi; gridType = g.type; boundsCache.clear(); zoneKey = ""; buildGrid(); grid.getScale().then((s) => { gridScale = s; }); sync(); }),
  ];
  const [meta, current] = await Promise.all([OBR.scene.getMetadata(), OBR.scene.items.getItems()]);
  sceneMeta = meta;
  mapId = meta[KEY.map] ?? null;
  items = current;
  sync();
}

OBR.onReady(async () => {
  await loadCatalog().then(buildPicker).catch(() => toast("The prop library didn't load."));
  [me.role, me.permissions, me.playerId, me.connectionId] = await Promise.all([
    OBR.player.getRole(), OBR.room.getPermissions(), OBR.player.getId(), OBR.player.getConnectionId(),
  ]);
  const showRole = () => { $("add").hidden = $("peek").hidden = $("terrain").hidden = me.role !== "GM"; if (me.role !== "GM") sculptMode(false); if (me.role !== "GM") peek = false; if (me.role !== "GM") $("picker").hidden = true; };
  showRole();
  OBR.player.onChange((player) => {
    if (player.role !== me.role) { me.role = player.role; showRole(); zoneKey = ""; sync(); }
  });
  OBR.room.onPermissionsChange((permissions) => { me.permissions = permissions; });
  OBR.broadcast.onMessage(CHANNEL, onDragMessage);
  OBR.room.onMetadataChange(loadHealth);
  OBR.room.getMetadata().then(loadHealth).catch(() => {});
  setSize($("size").value);
  OBR.scene.onReadyChange(openScene);
  openScene(await OBR.scene.isReady());
});
