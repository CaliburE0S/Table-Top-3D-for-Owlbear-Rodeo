// Names, rules and small helpers used by both the window and the background script.
export const NS = "com.tabletop3d";
export const KEY = {
  map: `${NS}/map`,      // scene: id of the map shown in 3D
  terrain: `${NS}/terrain`, // scene, per map: raised ground
  prop: `${NS}/prop`,    // item: id from props/catalog.json
  mini: `${NS}/mini`,    // item: a name in MINIS, or "none"; absent = match by token name
  face: `${NS}/face`,    // item: extra turn of a mini in degrees, so the flat token art stays put
  spell: `${NS}/spell`,  // item: {shape, size} for a spell template
  pose: `${NS}/pose`,    // item: "crouch" | "prone" (absent = ready to fight)
  zone: `${NS}/zone`,    // item: "smoke" | "darkness"
  enemy: `${NS}/enemy`,  // item: true
  auto: `${NS}/auto`,    // item: "hidden" | "revealed", set by auto-hide
};
const PARTY = { altair: "Altair", amelie: "Amelie", talu: "Talu", wolfwood: "Wolfwood" };

// Non-player characters: label, and the token names that pick them. Enemy
// tokens can be matched too. The more exact names come first.
const NPCS = {
  lareth: ["Lareth the Defiled", "lareth"],
  goblin_archer: ["Goblin archer", "goblin archer"],
  goblin_brawler: ["Goblin brawler", "goblin brawler"],
  goblin_scimitar: ["Goblin scimitar", "goblin scimitar", "goblin"],
  bugbear: ["Bugbear", "bugbear"],
  gnoll_boss: ["Gnoll boss", "gnoll boss"],
  gnoll_brute: ["Gnoll brute", "gnoll brute"],
  gnoll_javelin: ["Gnoll javelin thrower", "gnoll javelin"],
  gnoll: ["Gnoll", "gnoll"],
  patrol_axe: ["Patrolman axe", "patrolman axe", "patrolman verbobonc axe"],
  patrol_elf: ["Patrolman elf", "patrolman elf", "patrolman verbobonc elf", "elf patrolman"],
  patrol_mace: ["Patrolman mace", "patrolman mace", "patrolman verbobonc mace", "patrolman", "patrollman"],
  cultist_caster: ["Cultist spellcaster", "cultist spellcaster", "cultist caster", "cult spellcaster"],
  cultist_warrior: ["Cultist warrior", "cultist warrior", "cultist"],
  green_dragon: ["Green dragon", "green dragon", "green dragona"],
  arenea: ["Arenea", "arenea", "aranea"],
  ogre: ["Ogre", "ogre"],
  mercenary_bowman: ["Mercenary bowman", "mercenary bowman", "mercenary archer", "mercinary bowman"],
  mercenary_2: ["Mercenary 2", "mercenary 2", "mercinary 2"],
  mercenary_1: ["Mercenary 1", "mercenary", "mercinary"],
};
// These have one model: no crouch, and prone tips it onto its side.
export const ONE_POSE = new Set(Object.keys(NPCS));
// Players pick from the party only; the GM gets everyone.
export const minisFor = (role) => Object.keys(MINIS).filter((id) => role === "GM" || id in PARTY);
// NPCs that fight against the party. A new token of one is marked as an enemy.
export const isFoe = (id) => id in NPCS && !id.startsWith("mercenary");
// Squares a new token covers along each side (1 if not listed).
export const FOOTPRINT = { ogre: 2, green_dragon: 4 };
export const MINIS = { ...PARTY, ...Object.fromEntries(Object.entries(NPCS).map(([id, [label]]) => [id, label])) };

// Characters who stand taller or shorter than the rest.
export const MINI_SCALE = {
  talu: 1.15, // giantborn
  goblin_scimitar: 0.85, goblin_archer: 0.72, goblin_brawler: 0.8, // heads about 2/3 of the party's (raised weapons count in the height)
  bugbear: 1.25, mercenary_2: 1.08, // his spear stands above his head
  gnoll: 1.15, gnoll_javelin: 1.25, gnoll_brute: 1.35, gnoll_boss: 1.5, // his spear tip counts toward height
  green_dragon: 0.6, // fills its 4x4 squares and stands about 2.4 squares tall
  arenea: 0.33, // a third of a person's height, which just fills one square
};

// Which mini a token uses: the one picked for it, else one whose name it carries.
export function miniFor(item) {
  if (item.layer !== "CHARACTER") return null;
  const picked = item.metadata[KEY.mini];
  if (picked) return MINIS[picked] ? picked : null;
  const name = `${item.text?.plainText ?? ""} ${item.name ?? ""}`.toLowerCase().replace(/[_-]+/g, " ");
  const named = (words) => new RegExp(`\\b${words}s?\\b`).test(name);
  // An enemy never borrows a party member's look, whatever it's called.
  const party = item.metadata[KEY.enemy] ? undefined : Object.keys(PARTY).find(named);
  return party ?? Object.keys(NPCS).find((id) => NPCS[id].slice(1).some(named)) ?? null;
}

export const ZONES = {
  smoke: { label: "Smoke", color: "#9a9a9a", opacity: 0.55 },
  darkness: { label: "Darkness", color: "#000000", opacity: 0.8 },
};

// Spell templates: a color for each shape, and its starting size in squares.
export const SPELLS = {
  sphere: { label: "Sphere", color: "#ff7a33", size: 2 },
  cube: { label: "Cube", color: "#a86bff", size: 3 },
  cone: { label: "Cone", color: "#39b6ff", size: 3 },
  line: { label: "Line", color: "#46d160", size: 6 },
};

export const CHANNEL = `${NS}/drag`;
export const PIECE_LAYERS = ["CHARACTER", "MOUNT", "PROP"];

// Follow the room's own Owlbear permissions.
export function canMove(item, { role, permissions, playerId }) {
  if (item.locked) return false;
  if (role === "GM") return true;
  if (!permissions.includes(`${item.layer}_UPDATE`)) return false;
  if (item.layer === "CHARACTER" && permissions.includes("CHARACTER_OWNER_ONLY")) {
    return item.createdUserId === playerId;
  }
  return true;
}

export function canDelete(item, { role, permissions, playerId }) {
  if (item.locked) return false;
  if (role === "GM") return true;
  if (!permissions.includes(`${item.layer}_DELETE`)) return false;
  return !(item.layer === "CHARACTER" && permissions.includes("CHARACTER_OWNER_ONLY")) || item.createdUserId === playerId;
}

export function insideZone(point, zone, bounds) {
  const rx = bounds.width / 2;
  const ry = bounds.height / 2;
  if (!rx || !ry) return false;
  const dx = (point.x - bounds.center.x) / rx;
  const dy = (point.y - bounds.center.y) / ry;
  if (zone.shapeType === "CIRCLE") return dx * dx + dy * dy <= 1;
  return Math.abs(dx) <= 1 && Math.abs(dy) <= 1;
}

// Decide what auto-hide should do with one enemy. Returns null for "leave it".
// A token the GM hid by hand is never revealed, and a manual reveal is respected.
export function autoHideStep(item, covered) {
  const state = item.metadata[KEY.auto];
  const enemy = !!item.metadata[KEY.enemy];
  if (enemy && covered) {
    if (!state && item.visible) return { visible: false, state: "hidden" };
    if (state === "hidden" && item.visible) return { visible: true, state: "revealed" };
    return null;
  }
  if (state === "hidden") return { visible: true, state: undefined };
  if (state === "revealed") return { visible: item.visible, state: undefined };
  return null;
}

// Snap a center point, measured in grid squares. w and h are the footprint;
// "fine" pieces (walls and small things) snap to half squares.
export function snap(x, z, w, h = w, fine = false) {
  if (fine) return [Math.round(x * 2) / 2, Math.round(z * 2) / 2];
  const one = (v, size) => (size >= 1.5 && Math.round(size) % 2 === 0 ? Math.round(v) : Math.floor(v) + 0.5);
  return [one(x, w), one(z, h)];
}
