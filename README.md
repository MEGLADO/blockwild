# Blockwild The Minecraft 1:1 Clone by KIMI K3



Run: double-click `start.bat` (or `python serve.py 8000`) then open http://localhost:8000. The game starts at the title screen — pick a seed and Play, or Continue a saved world (autosaves every 30s and on tab-hide; Save & Quit in pause menu).

Deploy: the game is fully static — copy `index.html`, `src/`, and `vendor/` to any static host (e.g. drag the folder onto Netlify Drop) and share the link.

Test: `node test/run.js` runs the Node smoke tests for the DOM-free world/mesher logic. Coverage report: `npx c8 --reporter=text --src src node test/run.js`.

Architecture: DOM-free game logic (`core/`, `world/`, `gameplay/`, `entities/`) is separated from Three.js rendering (`render/`) and DOM UI (`ui/`), and covered by the Node tests.

## License

MIT — see [LICENSE](LICENSE). Three.js (`vendor/three.module.js`) is MIT-licensed by its authors. All textures and sounds are generated procedurally at runtime; there are no third-party game assets.
