# Table Top 3D for Owlbear Rodeo

A simple 3D table view for battle maps.

## Install

In Owlbear Rodeo, add an extension with this link:

    https://calibure0s.github.io/Table-Top-3D-for-Owlbear-Rodeo/manifest.json

## Use

- **GM:** right-click a map and pick **Send to 3D**. Add props with **+ Add prop**: search or pick a category. Right-click a prop to turn, resize, lock or remove it.
- **Everyone:** open the window from the top-left bar and detach it.
- **Move:** drag a piece. **Camera:** drag empty space to tilt and rotate, right-drag or two fingers to pan, scroll or pinch to zoom.
- **Poses:** right-click or double-tap a token.
- **Smoke and darkness (GM):** draw a shape, right-click it, pick Smoke or Darkness.
- **Auto-hide (GM):** right-click enemy tokens and pick **Mark as enemy**.

Owlbear's fog of war is not shown in the 3D view.

## Build

    npm install
    npm run build

## Spell templates

Anyone allowed to draw can tap **Spells** and pick a sphere, cube, cone or line. Drag the selected template to move it, drag its handle to aim, and right-click (double tap) it to resize or remove it. Tokens inside get a ring.

## Link a token to your sheet

Tap **Link token**, then tap your token. It links to your own sheet from the DC20 character sheet extension (you're asked which one if you have several).

Linked tokens show a health bar with current, max and temporary HP, visible to everyone. It appears once the sheet has saved with version 0.32.0 or later (change anything on it, such as HP).

## Add a token

Tap **+ Add token** and pick a model. The token appears near the middle of your view with a picture for the 2D map. Players are offered the four party models; the GM is offered all of them, and new goblin, bugbear, cultist and Lareth tokens are marked as enemies.

## NPC minis

Name a token Lareth, Goblin, Goblin archer, Goblin brawler, Bugbear, Cultist, Cultist spellcaster, Mercenary, Mercenary 2, Mercenary bowman, Arenea, Green dragon (new tokens cover 4x4 squares), Gnoll, Gnoll brute, Gnoll boss, Gnoll javelin thrower, Patrolman axe, Patrolman elf, Patrolman mace or Ogre (new Ogre tokens cover 2x2 squares), or pick one under **Choose mini…**. NPCs don't crouch; prone tips them onto their side.

## Smoke and darkness

As GM, right-click (double tap) the board and pick **Add smoke** or **Add darkness**. Right-click inside one to resize or remove it. Enemies inside are hidden from players.

## Minis

A token named Altair, Amelie, Talu or Wolfwood uses that mini automatically. Right-click (double tap) a token for **Choose mini…** and poses.

Tap a mini or prop once to show its arrow, then drag the round handle to turn it.

## Credits

Prop models are from the KayKit packs by Kay Lousberg (Dungeon Remastered, Furniture Bits, Halloween Bits, Restaurant Bits), released as CC0.

## Delete a token

Right-click (or double-tap) a token and choose **Delete token**, then confirm. It removes it from the Owlbear map too. Players need Owlbear's permission to delete characters.

## Detail: low or high

The **Detail** button is saved per device. Low (the default) is best for tablets. High uses sharper minis and drifting smoke and darkness, and suits PCs.

## Player view (GM)

**Player view** shows the board as players see it: hidden tokens disappear, darkness turns solid and enemy base colors are removed. Your own controls and camera stay the same.

## Add from the board

Right-click (or double-tap) an empty square and choose **Add token** or **Add prop** (GM) to place it there.

## Enemies by default

Monster and patrolman tokens are marked as enemies as soon as they appear (added or named). Mercenaries are not. **Unmark enemy** sticks.

## Terrain (GM)

Press **Terrain**, then drag on the map to raise ridges; the map picture drapes over the shape and tokens stand on top.
**Raise** paints to the chosen height, **Flatten** paints back to ground level, **Smooth** softens. While painting, right-drag (or two fingers) turns the camera.
Terrain is saved with the Owlbear scene, per map, and does not use room metadata. It does not change Owlbear's movement distance.

## Bodies

Three dead soldiers (fallen, on his back, and sitting) are in **+ Add prop**, under **Bodies**.
