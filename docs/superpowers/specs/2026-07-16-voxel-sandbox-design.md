# Voxel Sandbox Game — Design Spec

Date: 2026-07-16 · Status: approved by user · Location: `D:/voxel-game`

## Goal

A fully playable voxel sandbox game replicating Minecraft-style core mechanics with
original, procedurally generated placeholder assets (no Mojang IP). Browser-based,
Three.js, single-player first, structured so multiplayer/redstone-style logic can be
added later. Built in milestones; the game stays runnable after each one.

## Tech stack & constraints

- Three.js (pinned r160 module build vendored at `vendor/three.module.js`) — fully offline.
- No build step: plain `index.html` + ES modules + import map. Local server via `start.bat` (Python).
- All textures: 16×16 pixel-art tiles generated at runtime on a canvas atlas (NearestFilter).
- All sounds: procedural WebAudio. No asset files of any kind.
- Persistence: IndexedDB (browser equivalent of "saved to disk"): chunk edit deltas + player state + world time.
- Node 24 is used for smoke tests of DOM-free logic modules (`node test/run.js`).

## World constants

- Chunk: 16×16×128 (X×Z×Y), blocks as `Uint8Array`. Sea level y=32. Bedrock y=0–2 (ragged).
- Render distance default 6 chunks (slider 2–12 later). Seeded, deterministic worldgen (default seed 1337).

## Module layout

```
index.html, start.bat, vendor/three.module.js
src/
  core/     config, rng, noise (own seeded simplex + fBm), pool
  world/    blocks (registry), chunk, world, worldgen, lighting, mesher, save
  player/   controller, physics (AABB), raycast
  gameplay/ inventory, crafting, furnace, tools, health, drops
  entities/ mob, ai, spawner, animals
  render/   atlas, sky, chunkrenderer, effects
  ui/       hud, inventory-ui, menus, debug (F3), title
  audio/    sfx
test/       node-run smoke tests (DOM-free modules only)
```

Boundary rule: `core/`, `world/blocks`, `world/chunk`, `world/worldgen`, `world/mesher`,
`gameplay/*` logic stay DOM-free and three-free so they run under Node tests. `mesher`
emits plain arrays; `chunkrenderer` converts them to `BufferGeometry`.

## Key mechanics (simplifications explicitly accepted)

- **Rendering:** per-chunk culled meshing, one opaque + one translucent (water) mesh per
  chunk. Greedy meshing deferred; architecture allows it.
- **Worldgen:** simplex fBm — temperature+humidity biome map (plains/forest/desert/
  mountains/ocean), heightmap, trees, beaches, snow caps; M5 ore veins by depth
  (hash-placed, coal <90 / iron <48 / gold <24 / diamond <14, stone-only); M7
  caves (two-channel spaghetti + cavern voids, stone-only carve so oceans and
  beaches stay sealed) and rare hash-gated ravines.
- **Lighting (M3):** per-chunk sky-light + torch-light flood fill, baked into vertex
  colors with smooth per-corner sampling + AO; block edits relight whole affected
  chunks from scratch (no incremental light engine), day/night rebakes via a
  quantized sky factor spread over the chunk rebuild budget.
- **Physics:** AABB vs voxel grid, gravity, jump, sprint, swim, creative fly, fall damage.
- **Water (M4, built):** simplified flowing water — 8 ids (source + levels 1..7),
  tick-queue spread with 128 cells/update budget, 4096 queue cap, 0.15s per-cell
  re-run interval. Falls straight down keeping level, spreads +1 level over solid
  floors, decays when cut off from lower-level water; sources never decay. No
  level equalization between neighbors; falling into a pool just stops.
- **Mobs (M6, built):** AABB entities sharing the player's move-and-collide
  helper, 10Hz state-machine AI (wander/chase/flee/fuse), darkness spawning at
  night, daylight burn for shambler/bowman, crawler day-neutrality, blaster
  explosions with batched block edits, mob drops + XP, meat cooking.
- **Crafting (M5, built):** shaped recipes (trim-normalized, no mirroring) +
  shapeless, 2×2 inventory grid + 3×3 crafting table, click-based (not drag)
  slot UI, stacks to 64, furnace smelting with fuel seconds + stored XP paid on
  output collection, XP levels (cost 7+2·l). Coal/diamond ores drop items;
  iron/gold ores smelt; log→coal doubles as charcoal (simplification); furnace
  has no facing state (M7 polish).
- **Survival (M4, built):** health/hunger/breath, sprint drain, regen/starve,
  drowning, fall damage (formula floor(dist-3), water cancels), death/respawn
  screen (items kept — drop-on-death deferred to M6), tool tiers
  wood→stone→iron→diamond with durability and tier-gated ore drops (glass still
  drops itself by hand — simplification), sand/gravel gravity entities,
  swimming. Break time = hardness/tier-speed on matching tool type only.
- **Persistence (M7, built):** IndexedDB `blockwild` — full 32KB data for edited
  chunks only (simple, robust) + player/inventory/XP/stats/furnaces/world time
  in meta; applied as an overlay on chunk generation. Autosave 30s + tab-hide +
  Save & Quit. Corrupt save -> fresh world, no crash.
- **UI (M7, built):** title screen with seed input + Continue, pause menu
  (render distance 2-10 live, volume, mute, peaceful), F3 debug overlay,
  crosshair, damage flash.

## Error handling

Chunk gen/mesh failures are logged and skipped without killing the loop; corrupt saves
fall back to a fresh world; pointer-lock loss pauses the game.

## Testing

`node test/run.js` smoke-tests DOM-free logic (determinism, mesher face counts, recipe
and inventory behavior). Each milestone is play-checked via local server. Target 60 FPS.

## Milestones

1. Scaffold + terrain gen + culled meshing + procedural atlas + fly camera
2. First-person controller, collision, block break/place, hardness, hotbar, drops
3. Day/night cycle, sky/sun/moon/stars, flood-fill lighting, torches
4. Survival: health/hunger/fall damage/death screen, tool tiers, sand/gravel gravity, water flow
5. Inventory, crafting, furnace, XP
6. Mobs + animals + spawning + AI + drops
7. Caves/ores polish, title/pause/F3 UI, sounds, perf (pooling, frustum culling), IndexedDB saves

## Future hooks (commented in code, not built)

Redstone-style logic: block-update event bus in `world`. Multiplayer: world/entity state
kept serializable; block edits go through a single `setBlock` path that can be networked.
