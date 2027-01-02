import * as THREE from "three";
import { buildShape, buildCurve } from "@owlbear-rodeo/sdk";
import { KEY, SPELLS } from "./shared.js";

// Spell areas. Each is an ordinary Owlbear drawing, so it shows on the 2D map too.
// Sizes are in grid squares: sphere radius, cube side, cone and line length.
const rad = THREE.MathUtils.degToRad;

// Outline in the template's own space, pointing along +x.
export function outline(shape, s) {
  if (shape === "sphere") {
    return Array.from({ length: 48 }, (_, i) => [Math.cos((i / 48) * Math.PI * 2) * s, Math.sin((i / 48) * Math.PI * 2) * s]);
  }
  if (shape === "cube") return [[-s / 2, -s / 2], [s / 2, -s / 2], [s / 2, s / 2], [-s / 2, s / 2]];
  if (shape === "cone") return [[0, 0], [s, -s / 2], [s, s / 2]]; // as wide at the end as it is long
  return [[0, -0.5], [s, -0.5], [s, 0.5], [0, 0.5]];
}

export function covers(spell, x, z) {
  const { shape, size: s, scale } = spell;
  const a = -rad(spell.rotation);
  const dx = x - spell.x, dz = z - spell.z;
  const lx = (dx * Math.cos(a) - dz * Math.sin(a)) / scale;
  const lz = (dx * Math.sin(a) + dz * Math.cos(a)) / scale;
  if (shape === "sphere") return Math.hypot(lx, lz) <= s + 0.01;
  if (shape === "cube") return Math.abs(lx) <= s / 2 + 0.01 && Math.abs(lz) <= s / 2 + 0.01;
  if (shape === "cone") return lx > 0.1 && lx <= s + 0.01 && Math.abs(lz) <= lx / 2 + 0.25;
  return lx > 0.1 && lx <= s + 0.01 && Math.abs(lz) <= 0.51;
}

// How far the aiming handle sits from the origin.
export const reachOf = (spell) => (spell.shape === "cube" ? spell.size / 2 : spell.size) * spell.scale;

export function buildTemplate(shape, x, z, dpi) {
  const { label, color, size } = SPELLS[shape];
  const builder = shape === "sphere"
    ? buildShape().shapeType("CIRCLE").width(size * 2 * dpi).height(size * 2 * dpi)
    : buildCurve().points(outline(shape, size).map(([px, py]) => ({ x: px * dpi, y: py * dpi }))).tension(0).closed(true);
  return builder.position({ x: x * dpi, y: z * dpi }).layer("DRAWING").name(label)
    .metadata({ [KEY.spell]: { shape, size } })
    .fillColor(color).fillOpacity(0.3).strokeColor(color).strokeWidth(5).build();
}

// Change an existing drawing to a new size.
export function resizeDraft(draft, shape, size, dpi) {
  draft.metadata[KEY.spell] = { shape, size };
  if (shape === "sphere") draft.width = draft.height = size * 2 * dpi;
  else draft.points = outline(shape, size).map(([x, y]) => ({ x: x * dpi, y: y * dpi }));
}

export function spellLayer(scene, heightAt = () => 0) {
  const spells = new Map();
  const group = new THREE.Group();
  scene.add(group);

  const dispose = (spell) => {
    group.remove(spell.mesh);
    spell.mesh.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    spells.delete(spell.id);
  };

  function build(spell) {
    const points = outline(spell.shape, spell.size);
    const flat = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, z)));
    const { color } = SPELLS[spell.shape];
    const material = (opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
    const fill = new THREE.Mesh(new THREE.ShapeGeometry(flat).rotateX(Math.PI / 2), material(0.3));
    const strips = [];
    points.forEach(([ax, az], i) => {
      const [bx, bz] = points[(i + 1) % points.length];
      const length = Math.hypot(bx - ax, bz - az);
      const nx = (-(bz - az) / length) * 0.04, nz = ((bx - ax) / length) * 0.04;
      strips.push(ax + nx, 0, az + nz, bx + nx, 0, bz + nz, bx - nx, 0, bz - nz, ax + nx, 0, az + nz, bx - nx, 0, bz - nz, ax - nx, 0, az - nz);
    });
    const edge = new THREE.Mesh(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(strips, 3)), material(0.95));
    fill.add(edge);
    return fill;
  }

  function place(spell) {
    // On raised ground the area draws over the hills, not inside them.
    const y = heightAt(spell.x, spell.z);
    spell.mesh.position.set(spell.x, y + 0.035, spell.z);
    spell.mesh.traverse((o) => { if (o.material) o.material.depthTest = !y; });
    spell.mesh.rotation.y = -rad(spell.rotation);
    spell.mesh.scale.set(spell.scale, 1, spell.scale);
  }

  return {
    get: (id) => spells.get(id),
    all: () => [...spells.values()],
    place,
    sync(items, dpi) {
      const seen = new Set();
      for (const item of items) {
        const data = item.metadata[KEY.spell];
        if (!data || !SPELLS[data.shape] || !(data.size > 0)) continue;
        seen.add(item.id);
        let spell = spells.get(item.id);
        if (spell && (spell.shape !== data.shape || spell.size !== data.size)) { dispose(spell); spell = null; }
        if (!spell) {
          spell = { id: item.id, shape: data.shape, size: data.size, held: null };
          spell.mesh = build(spell);
          spell.mesh.userData.spell = item.id;
          group.add(spell.mesh);
          spells.set(item.id, spell);
        }
        spell.item = item;
        const saved = `${item.position.x},${item.position.y},${item.rotation},${item.scale.x}`;
        // A new saved spot replaces any live preview.
        if (spell.saved !== saved) {
          spell.saved = saved;
          Object.assign(spell, { x: item.position.x / dpi, z: item.position.y / dpi, rotation: item.rotation || 0, scale: Math.abs(item.scale.x) || 1 });
        }
        place(spell);
      }
      for (const spell of [...spells.values()]) if (!seen.has(spell.id)) dispose(spell);
    },
    // The newest template under a ray, if any.
    pick(raycaster) {
      const [first] = raycaster.intersectObjects(group.children, false);
      return first ? spells.get(first.object.userData.spell) : null;
    },
  };
}
