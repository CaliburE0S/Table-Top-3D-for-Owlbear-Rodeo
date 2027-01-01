import OBR from "@owlbear-rodeo/sdk";

// Links a token to a sheet from the DC20 character sheet extension, using the
// same data it does: sheets in room metadata, {id, kind} on the token.
const SHEET = "io.github.calibure0s.dc20";
export const LINK_KEY = `${SHEET}/link`;

async function nameOf(record) {
  try {
    const bytes = Uint8Array.from(atob(record.data), (c) => c.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return JSON.parse(await new Response(stream).text()).name || "Unnamed";
  } catch {
    return "Unnamed";
  }
}

// This player's sheets, most recently saved first.
export async function mySheets(playerId) {
  const meta = await OBR.room.getMetadata();
  const mine = Object.entries(meta)
    .filter(([key, r]) => key.startsWith(`${SHEET}/c/`) && r?.ownerId === playerId && typeof r.data === "string")
    .map(([, r]) => r)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return Promise.all(mine.map(async (r) => ({ id: r.id, name: await nameOf(r) })));
}
