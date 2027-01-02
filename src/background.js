import OBR from "@owlbear-rodeo/sdk";
import { KEY, NS, ZONES, insideZone, autoHideStep, miniFor, isFoe } from "./shared.js";

const icon = new URL("icon.svg", location.href).pathname;
const has = (key) => ({ key: ["metadata", key], value: undefined, operator: "!=" });
const layer = (value) => ({ key: "layer", value });

function createMenus() {
  OBR.contextMenu.create({
    id: `${NS}/send`,
    icons: [{ icon, label: "Send to 3D", filter: { roles: ["GM"], max: 1, every: [layer("MAP"), { key: "type", value: "IMAGE" }] } }],
    onClick: (context) => OBR.scene.setMetadata({ [KEY.map]: context.items[0].id }),
  });
  for (const [kind, { label, color, opacity }] of Object.entries(ZONES)) {
    OBR.contextMenu.create({
      id: `${NS}/${kind}`,
      icons: [{ icon, label, filter: { roles: ["GM"], every: [layer("DRAWING")] } }],
      onClick: (context) => OBR.scene.items.updateItems(context.items, (drafts) => {
        for (const d of drafts) {
          d.metadata[KEY.zone] = kind;
          if (d.style) { d.style.fillColor = color; d.style.fillOpacity = opacity; }
        }
      }),
    });
  }
  OBR.contextMenu.create({
    id: `${NS}/clear-zone`,
    icons: [{ icon, label: "Remove smoke/darkness", filter: { roles: ["GM"], every: [has(KEY.zone)] } }],
    onClick: (context) => OBR.scene.items.updateItems(context.items, (drafts) => {
      for (const d of drafts) delete d.metadata[KEY.zone];
    }),
  });
  OBR.contextMenu.create({
    id: `${NS}/enemy`,
    icons: [
      { icon, label: "Mark as enemy", filter: { roles: ["GM"], every: [layer("CHARACTER"), { key: ["metadata", KEY.enemy], value: true, operator: "!=" }] } },
      { icon, label: "Unmark enemy", filter: { roles: ["GM"], every: [layer("CHARACTER")] } },
    ],
    onClick: (context) => {
      const mark = !context.items.every((i) => i.metadata[KEY.enemy]);
      OBR.scene.items.updateItems(context.items, (drafts) => {
        for (const d of drafts) {
          if (mark) d.metadata[KEY.enemy] = true;
          else d.metadata[KEY.enemy] = false; // remembered, so it isn't marked again
        }
      });
    },
  });
}

// Auto-hide: only the GM's browser makes changes.
let running = false;
let again = false;
async function autoHide() {
  if (running) { again = true; return; }
  running = true;
  try {
    do {
      again = false;
      if ((await OBR.player.getRole()) !== "GM" || !(await OBR.scene.isReady())) continue;
      const items = await OBR.scene.items.getItems();
      // Monster tokens are enemies from the start, however they were brought out.
      const foes = items.filter((i) => i.metadata[KEY.enemy] === undefined && isFoe(miniFor(i))).map((i) => i.id);
      if (foes.length) {
        await OBR.scene.items.updateItems(foes, (drafts) => {
          for (const d of drafts) d.metadata[KEY.enemy] = true;
        });
        again = true;
        continue;
      }
      const zones = [];
      for (const z of items.filter((i) => i.metadata[KEY.zone])) {
        zones.push([z, await OBR.scene.items.getItemBounds([z.id])]);
      }
      const changes = new Map();
      for (const item of items) {
        if (!item.metadata[KEY.enemy] && !item.metadata[KEY.auto]) continue;
        let covered = false;
        if (zones.length) {
          const { center } = await OBR.scene.items.getItemBounds([item.id]);
          covered = zones.some(([z, b]) => insideZone(center, z, b));
        }
        const step = autoHideStep(item, covered);
        if (step) changes.set(item.id, step);
      }
      if (changes.size) {
        await OBR.scene.items.updateItems([...changes.keys()], (drafts) => {
          for (const d of drafts) {
            const step = changes.get(d.id);
            d.visible = step.visible;
            if (step.state) d.metadata[KEY.auto] = step.state;
            else delete d.metadata[KEY.auto];
          }
        });
      }
    } while (again);
  } finally {
    running = false;
  }
}

OBR.onReady(() => {
  createMenus();
  OBR.scene.items.onChange(() => autoHide());
  OBR.scene.onReadyChange((ready) => ready && autoHide());
  autoHide();
});
