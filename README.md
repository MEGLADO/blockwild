# Blockwild (Voxel Game)

Minecraft-style voxel sandbox in the browser (Three.js, procedural assets, no build step). Single-player survival: infinite seeded terrain, crafting, mobs, day/night — all mechanics replicated with original procedural textures and sounds (no Mojang assets).

Use cases: a hackable reference for voxel engine techniques (chunked meshing, flood-fill lighting, simplex worldgen, AABB physics), a base for your own browser voxel game, or just a playable survival sandbox — all plain ES modules, zero dependencies to install, no bundler.

Run: double-click `start.bat` (or `python serve.py 8000`) then open http://localhost:8000. The game starts at the title screen — pick a seed and Play, or Continue a saved world (autosaves every 30s and on tab-hide; Save & Quit in pause menu).

Deploy: the game is fully static — copy `index.html`, `src/`, and `vendor/` to any static host (e.g. drag the folder onto Netlify Drop) and share the link.

Controls: WASD move, Space jump/swim up, Shift sprint, E inventory, F3 debug overlay, F fly mode (Space up, C down), Esc pause menu. LMB break blocks / attack mobs, RMB place block / eat food / open crafting table + furnace, 1-9/wheel select.

Features: seeded terrain with biomes/trees/ore veins and caves/caverns/ravines, walk/fly physics, block break/place, a 20-minute day/night cycle (dynamic sky, sun, moon, stars), flood-fill voxel lighting (sunlight + torch light baked into chunk meshes), glowing torches, survival stats (health/hunger/breath), fall damage, death/respawn, swimming, tool tiers with durability, eating, sand/gravel gravity, simplified flowing water, 36-slot inventory with 2×2 + 3×3 crafting, furnace smelting with fuel + XP, experience levels, hostile mobs at night (shambler/bowman/crawler/blaster) plus passive animals, combat and mob loot, procedural WebAudio sounds, pause menu with render-distance/volume/mute/peaceful settings, F3 debug overlay, and IndexedDB world saves.

Test: `node test/run.js` runs the Node smoke tests for the DOM-free world/mesher logic.

Architecture: the design spec (module layout, simplifications, milestone history) lives in `docs/superpowers/specs/`. DOM-free game logic (`core/`, `world/`, `gameplay/`, `entities/`) is separated from Three.js rendering (`render/`) and DOM UI (`ui/`), and covered by the Node tests.

## License

MIT — see [LICENSE](LICENSE). Three.js (`vendor/three.module.js`) is MIT-licensed by its authors. All textures and sounds are generated procedurally at runtime; there are no third-party game assets.
