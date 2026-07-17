// render/atlas.js — procedural 16x16 texture atlas on a canvas. Browser-only.
// Every tile is original pixel art drawn from a seeded rng (no asset files).
// uv map values are [u0,v0,u1,v1] with v0 the TOP of the tile in WebGL space
// (canvas y grows downward; we flip here so mesher code stays simple).
// Emissive blocks (torch) are not special here: their glow is baked into
// vertex colors by the mesher from the torch-light volume (world/lighting.js).

import * as THREE from 'three';
import { mulberry32 } from '../core/rng.js';
import { SEED } from '../core/config.js';

const TILE = 16;
const COLS = 8;

function fill(g, color) { g.fillStyle = color; g.fillRect(0, 0, TILE, TILE); }
function px(g, x, y, color) { g.fillStyle = color; g.fillRect(x, y, 1, 1); }
function pick(rng, arr) { return arr[(rng() * arr.length) | 0]; }

// Whole-tile random speckle from a small palette.
function speckle(g, rng, palette) {
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++)
      px(g, x, y, pick(rng, palette));
}

function stoneBase(g, rng) {
  speckle(g, rng, ['#8d8d8d', '#8d8d8d', '#848484', '#969696', '#7c7c7c']);
}

function oreSpots(g, rng, color, count) {
  for (let i = 0; i < count; i++) {
    const x = 1 + ((rng() * 13) | 0), y = 1 + ((rng() * 13) | 0);
    px(g, x, y, color); px(g, x + 1, y, color);
    px(g, x, y + 1, color);
    if (rng() < 0.5) px(g, x + 1, y + 1, color);
    if (rng() < 0.4) px(g, x - 1, y, color);
  }
}

const PAINTERS = {
  grass_top(g, rng) {
    speckle(g, rng, ['#63a53e', '#63a53e', '#578f36', '#6fb546', '#5b9a3a']);
  },
  grass_side(g, rng) {
    PAINTERS.dirt(g, rng);
    const greens = ['#63a53e', '#578f36', '#6fb546'];
    for (let x = 0; x < TILE; x++) {
      const depth = 3 + ((rng() * 2) | 0); // ragged 3-4px green strip
      for (let y = 0; y < depth; y++) px(g, x, y, pick(rng, greens));
    }
  },
  dirt(g, rng) {
    speckle(g, rng, ['#8a5f3c', '#8a5f3c', '#7d5636', '#96694a', '#745031']);
  },
  stone: stoneBase,
  cobblestone(g, rng) {
    fill(g, '#565656'); // mortar gaps
    const grays = ['#8a8a8a', '#7f7f7f', '#939393', '#787878'];
    for (let cy = 0; cy < 4; cy++) {
      for (let cx = 0; cx < 4; cx++) {
        const ox = cx * 4 + ((rng() * 2) | 0) - 1, oy = cy * 4 + ((rng() * 2) | 0) - 1;
        const c = pick(rng, grays);
        g.fillStyle = c;
        g.fillRect(ox + 1, oy + 1, 3, 3); // rounded-ish stone inside the gap
        px(g, ox + 1, oy + 1, '#9d9d9d'); // highlight corner
      }
    }
  },
  sand(g, rng) {
    speckle(g, rng, ['#dcd29b', '#dcd29b', '#d2c790', '#e6dcab', '#cfc28a']);
  },
  sandstone(g, rng) {
    PAINTERS.sand(g, rng);
    for (let x = 0; x < TILE; x++) {
      px(g, x, 0, '#c9bd85'); px(g, x, 1, '#d2c790');
      px(g, x, 12, '#d2c790'); px(g, x, 13, '#c9bd85');
      px(g, x, 14, '#c2b27c'); px(g, x, 15, '#c9bd85');
    }
  },
  gravel(g, rng) {
    speckle(g, rng, ['#8a8a8a', '#9b8f7a', '#6f6f6f', '#a89f8d', '#7d7468']);
    for (let i = 0; i < 8; i++) { // a few 2px pebbles
      const x = (rng() * 14) | 0, y = (rng() * 14) | 0, c = pick(rng, ['#5f5f5f', '#b0a696']);
      px(g, x, y, c); px(g, x + 1, y, c); px(g, x, y + 1, c);
    }
  },
  water(g, rng) {
    fill(g, '#3f76e4');
    for (let y = 0; y < TILE; y++) {
      const off = Math.round(Math.sin(y * 1.3) * 2);
      for (let x = 0; x < TILE; x++) {
        const w = (x + off + TILE) % TILE;
        if (w % 7 < 2) px(g, x, y, '#5a8ff0');      // light crest
        else if (w % 7 === 3) px(g, x, y, '#335fc4'); // dark trough
      }
    }
  },
  bedrock(g, rng) {
    fill(g, '#2b2b2b');
    for (let i = 0; i < 26; i++) {
      const x = (rng() * 14) | 0, y = (rng() * 14) | 0, c = pick(rng, ['#1a1a1a', '#3d3d3d', '#101010']);
      g.fillStyle = c;
      g.fillRect(x, y, 1 + ((rng() * 3) | 0), 1 + ((rng() * 2) | 0));
    }
  },
  log_side(g, rng) {
    for (let x = 0; x < TILE; x++) {
      const c = pick(rng, ['#6b4f2a', '#5d4423', '#7a5a32', '#63481f']);
      for (let y = 0; y < TILE; y++) {
        px(g, x, y, rng() < 0.12 ? '#4e3a1d' : c); // vertical bark stripes + knots
      }
    }
  },
  log_top(g, rng) {
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5)) | 0; // square rings
        let c;
        if (d >= 7) c = '#5d4423';                     // bark edge
        else c = d % 2 === 0 ? '#b08a4f' : '#8a6a3c';  // growth rings
        px(g, x, y, c);
      }
    }
  },
  leaves(g, rng) {
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        if (rng() < 0.12) continue; // transparent holes (cut out by alphaTest)
        px(g, x, y, pick(rng, ['#3e7a2e', '#35682a', '#478a34', '#2f5d25']));
      }
    }
  },
  snow(g, rng) {
    speckle(g, rng, ['#f2f7f7', '#f2f7f7', '#e4eeee', '#ffffff', '#dce9ea']);
  },
  coal_ore(g, rng) { stoneBase(g, rng); oreSpots(g, rng, '#2e2e2e', 4); },
  iron_ore(g, rng) { stoneBase(g, rng); oreSpots(g, rng, '#d8a583', 4); },
  gold_ore(g, rng) { stoneBase(g, rng); oreSpots(g, rng, '#f0d23f', 4); },
  diamond_ore(g, rng) { stoneBase(g, rng); oreSpots(g, rng, '#5fe8e0', 4); },
  planks(g, rng) {
    for (let y = 0; y < TILE; y++) {
      const board = (y / 4) | 0;
      for (let x = 0; x < TILE; x++) {
        let c = pick(rng, ['#a9824f', '#a07a48', '#b08a54']);
        if (y % 4 === 3) c = '#7d5f38';                          // horizontal seam
        const seamX = (board % 2 === 0 ? 11 : 4);                // staggered board ends
        if (x === seamX && y % 4 !== 3) c = '#7d5f38';
        px(g, x, y, c);
      }
    }
  },
  glass(g, rng) {
    // transparent interior; white frame + faint diagonal streak
    g.clearRect(0, 0, TILE, TILE);
    g.fillStyle = '#e8f4f8';
    g.fillRect(0, 0, TILE, 1); g.fillRect(0, TILE - 1, TILE, 1);
    g.fillRect(0, 0, 1, TILE); g.fillRect(TILE - 1, 0, 1, TILE);
    g.fillStyle = 'rgba(232,244,248,0.55)';
    for (let i = 2; i < 12; i++) g.fillRect(i, 13 - i, 2, 1); // streak (survives alphaTest)
  },
  torch(g, rng) {
    // transparent bg; wooden stick + bright flame tip (alphaTest cuts the rest)
    g.clearRect(0, 0, TILE, TILE);
    for (let y = 6; y < TILE; y++) {
      for (let x = 7; x <= 8; x++) px(g, x, y, pick(rng, ['#6b4f2a', '#5d4423', '#7a5a32']));
    }
    // flame: pale core over orange body, slightly jittered per column
    px(g, 7, 2, '#fff2a8'); px(g, 8, 2, '#fff2a8');
    for (let y = 3; y <= 5; y++) {
      for (let x = 6; x <= 9; x++) {
        const core = x >= 7 && x <= 8 && y <= 4;
        px(g, x, y, core ? '#ffd75e' : pick(rng, ['#f7a83c', '#e8802a', '#f7a83c']));
      }
    }
  },
  item_apple(g, rng) {
    // red circle + brown stem + green leaf on transparent bg
    g.clearRect(0, 0, TILE, TILE);
    const cx = 7.5, cy = 9.5, r = 5;
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d > r) continue;
        px(g, x, y, d > r - 1 ? '#a32b1e' : pick(rng, ['#d43a2a', '#d43a2a', '#c93424', '#e04838']));
      }
    }
    px(g, 4, 7, '#f2a49c'); px(g, 5, 6, '#f2a49c'); // highlight
    px(g, 7, 3, '#5d4423'); px(g, 8, 3, '#5d4423'); px(g, 8, 2, '#5d4423'); // stem
    px(g, 9, 2, '#4e8a2e'); px(g, 10, 2, '#4e8a2e'); px(g, 10, 1, '#63a53e'); px(g, 11, 1, '#63a53e'); // leaf
  },
};

// M4 tool sprites: diagonal wooden stick + head in a tier color. All 16 tools
// share one painter factory; heads differ per tool kind.
const TIER_COLORS = {
  wooden: '#a9824f', stone: '#8d8d8d', iron: '#d8d8d8', diamond: '#5fe8e0',
};

function toolPainter(material, kind) {
  return (g, rng) => {
    g.clearRect(0, 0, TILE, TILE);
    const c = TIER_COLORS[material];
    const dark = material === 'diamond' ? '#3fb8b0' : '#00000055';
    // stick: diagonal from bottom-left to top-right (canvas y grows downward)
    for (let i = 0; i <= 6; i++) {
      px(g, 3 + i, 13 - i, pick(rng, ['#6b4f2a', '#5d4423', '#7a5a32']));
      if (i < 6) px(g, 4 + i, 13 - i, '#5d4423'); // 2px wide lower half
    }
    const jitter = () => (rng() < 0.3 ? dark : c);
    if (kind === 'pickaxe') {
      // horizontal 6px bar across the top + downward tips
      for (let x = 8; x <= 14; x++) { px(g, x, 2, jitter()); px(g, x, 3, c); }
      px(g, 8, 4, c); px(g, 14, 4, c);
    } else if (kind === 'axe') {
      // 4x4 head blob at the top end, lighter blade edge on the right
      for (let y = 2; y <= 5; y++) for (let x = 10; x <= 13; x++) px(g, x, y, jitter());
      px(g, 14, 3, c); px(g, 14, 4, c);
    } else if (kind === 'shovel') {
      // 3x4 blade at the top end
      for (let y = 2; y <= 5; y++) for (let x = 10; x <= 12; x++) px(g, x, y, jitter());
      px(g, 11, 2, dark);
    } else { // sword: blade continues the diagonal + crossguard
      for (let i = 0; i <= 4; i++) {
        px(g, 10 + i, 6 - i, c);
        px(g, 11 + i, 6 - i, jitter());
      }
      px(g, 14, 1, c); // tip
      px(g, 9, 6, '#5d4423'); px(g, 10, 7, '#5d4423'); px(g, 11, 7, '#5d4423'); // guard
    }
  };
}

for (const material of ['wooden', 'stone', 'iron', 'diamond']) {
  for (const kind of ['pickaxe', 'axe', 'shovel', 'sword']) {
    PAINTERS[`item_${material}_${kind}`] = toolPainter(material, kind);
  }
}

// M5 material/gem sprites + utility block faces.
Object.assign(PAINTERS, {
  item_stick(g, rng) {
    g.clearRect(0, 0, TILE, TILE);
    for (let i = 0; i < 10; i++) {
      px(g, 3 + i, 12 - i, pick(rng, ['#8a6a3c', '#7a5a32', '#6b4f2a']));
      px(g, 4 + i, 12 - i, '#5d4423');
    }
  },
  item_coal(g, rng) {
    g.clearRect(0, 0, TILE, TILE);
    for (let y = 4; y <= 12; y++) {
      for (let x = 3; x <= 12; x++) {
        const d = Math.hypot(x - 7.5, y - 8.5);
        if (d > 4.6) continue;
        px(g, x, y, d > 3.6 ? '#141414' : pick(rng, ['#2e2e2e', '#262626', '#383838', '#1f1f1f']));
      }
    }
    px(g, 6, 6, '#5a5a5a'); px(g, 7, 5, '#4a4a4a'); // highlights
  },
  item_iron_ingot(g, rng) { ingotSprite(g, rng, ['#e8e8e8', '#d8d8d8', '#c8c8c8'], '#a8a8a8'); },
  item_gold_ingot(g, rng) { ingotSprite(g, rng, ['#f7e75e', '#f0d23f', '#e5c234'], '#b8963a'); },
  item_diamond(g, rng) {
    g.clearRect(0, 0, TILE, TILE);
    const rows = ['....XX....', '...XXXX...', '..XXXXXX..', '.XXXXXXXX.', 'XXXXXXXXXX',
      '.XXXXXXXX.', '..XXXXXX..', '...XXXX...', '....XX....'];
    for (let y = 0; y < rows.length; y++) {
      for (let x = 0; x < rows[y].length; x++) {
        if (rows[y][x] !== 'X') continue;
        px(g, x + 3, y + 3, y < 4 ? pick(rng, ['#8ff5ee', '#5fe8e0']) : pick(rng, ['#5fe8e0', '#3fb8b0']));
      }
    }
  },
  crafting_table_top(g, rng) {
    PAINTERS.planks(g, rng);
    g.fillStyle = '#7d5f38';
    g.fillRect(0, 0, TILE, 1); g.fillRect(0, TILE - 1, TILE, 1);
    g.fillRect(0, 0, 1, TILE); g.fillRect(TILE - 1, 0, 1, TILE);
    g.fillRect(4, 4, 1, 8); g.fillRect(11, 4, 1, 8); g.fillRect(4, 4, 8, 1); g.fillRect(4, 11, 8, 1);
  },
  crafting_table_side(g, rng) {
    PAINTERS.planks(g, rng);
    g.fillStyle = '#7d5f38';
    g.fillRect(0, 0, TILE, 2); // dark rim under the top
    // tool silhouettes: small hammer + saw hints
    g.fillStyle = '#5d4423';
    g.fillRect(3, 5, 2, 6); g.fillRect(2, 4, 4, 2);
    g.fillRect(11, 4, 2, 7); g.fillRect(10, 10, 4, 2);
  },
  furnace_side(g, rng) {
    PAINTERS.cobblestone(g, rng);
    g.fillStyle = '#3a3a3a';
    g.fillRect(0, 0, TILE, 1); g.fillRect(0, TILE - 1, TILE, 1);
    g.fillRect(0, 0, 1, TILE); g.fillRect(TILE - 1, 0, 1, TILE);
  },
  furnace_top(g, rng) {
    PAINTERS.cobblestone(g, rng);
    g.fillStyle = '#2b2b2b';
    g.fillRect(4, 4, 8, 8); // dark firebox opening
    g.fillStyle = '#1a1a1a';
    g.fillRect(5, 5, 6, 6);
  },
});

function ingotSprite(g, rng, palette, edge) {
  g.clearRect(0, 0, TILE, TILE);
  for (let y = 6; y <= 11; y++) {
    for (let x = 2; x <= 13; x++) {
      const corner = (y === 6 || y === 11) && (x < 4 || x > 11);
      if (corner) continue;
      px(g, x, y, y === 6 || y === 11 || x === 2 || x === 13 ? edge : pick(rng, palette));
    }
  }
}

// M6 food/material sprites.
function meatSprite(g, rng, palette, edge) { // meat slab with a fat cap
  g.clearRect(0, 0, TILE, TILE);
  for (let y = 5; y <= 11; y++) {
    for (let x = 2; x <= 13; x++) {
      if ((y === 5 || y === 11) && (x < 3 || x > 12)) continue;
      px(g, x, y, y <= 6 ? pick(rng, ['#f2d8d0', '#ecd0c4']) : pick(rng, palette));
      if (x === 2 || x === 13 || y === 11) px(g, x, y, edge);
    }
  }
}
Object.assign(PAINTERS, {
  item_raw_porkchop(g, rng) { meatSprite(g, rng, ['#e88a8a', '#e08080', '#d97676'], '#b85c5c'); },
  item_cooked_porkchop(g, rng) { meatSprite(g, rng, ['#a0662f', '#965c28', '#8a5223'], '#6e3f1c'); },
  item_raw_beef(g, rng) { meatSprite(g, rng, ['#c94f4f', '#bf4646', '#b23e3e'], '#8f3232'); },
  item_cooked_beef(g, rng) { meatSprite(g, rng, ['#7a4a26', '#6e4220', '#633a1c'], '#4e2f16'); },
  item_raw_chicken(g, rng) { meatSprite(g, rng, ['#f0b8b0', '#e8aaa2', '#e09d95'], '#c08078'); },
  item_cooked_chicken(g, rng) { meatSprite(g, rng, ['#c08a4a', '#b5803f', '#a97536'], '#8a5f2c'); },
  item_rotten_flesh(g, rng) { meatSprite(g, rng, ['#7a8a3a', '#6e7d33', '#63702c'], '#4c5622'); },
  item_bone(g, rng) {
    g.clearRect(0, 0, TILE, TILE);
    for (let i = 0; i < 8; i++) px(g, 4 + i, 11 - i, pick(rng, ['#e8e8e0', '#dcdcd4', '#d0d0c8']));
    for (const [x, y] of [[3, 11], [3, 12], [4, 12], [11, 3], [12, 3], [12, 4]]) px(g, x, y, '#e8e8e0');
  },
  item_string(g, rng) {
    g.clearRect(0, 0, TILE, TILE);
    for (let i = 0; i < 12; i++) {
      px(g, 2 + i, 4 + ((i * 5) % 8), pick(rng, ['#d8d8d8', '#c8c8c8', '#b8b8b8']));
      if (i % 3 === 0) px(g, 2 + i, 5 + ((i * 5) % 8), '#c8c8c8');
    }
  },
  item_blast_powder(g, rng) {
    g.clearRect(0, 0, TILE, TILE);
    for (let y = 9; y <= 13; y++) {
      for (let x = 3; x <= 12; x++) {
        if (y === 9 && (x < 5 || x > 10)) continue;
        px(g, x, y, pick(rng, ['#4a4a4a', '#3d3d3d', '#565656', '#2e2e2e']));
      }
    }
    px(g, 7, 8, '#565656'); px(g, 8, 8, '#3d3d3d');
  },
  item_wool(g, rng) {
    g.clearRect(0, 0, TILE, TILE);
    for (let y = 4; y <= 12; y++) {
      for (let x = 3; x <= 12; x++) {
        const d = Math.hypot(x - 7.5, y - 8);
        if (d > 4.6) continue;
        px(g, x, y, d > 3.6 ? '#d0d0cc' : pick(rng, ['#f2f2ee', '#e8e8e4', '#ffffff', '#e0e0dc']));
      }
    }
  },
  item_feather(g, rng) {
    g.clearRect(0, 0, TILE, TILE);
    for (let i = 0; i < 9; i++) {
      px(g, 8, 3 + i, '#b8b8b0'); // shaft
      if (i < 6) { px(g, 7, 3 + i, pick(rng, ['#f2f2ee', '#e8e8e4'])); px(g, 9, 4 + i, '#e8e8e4'); }
      if (i < 3) { px(g, 6, 3 + i, '#e8e8e4'); px(g, 10, 4 + i, '#f2f2ee'); }
    }
  },
});

const TILE_NAMES = Object.keys(PAINTERS);

export function buildAtlas() {
  const names = TILE_NAMES;
  const rows = Math.ceil(names.length / COLS);
  const canvas = document.createElement('canvas');
  canvas.width = COLS * TILE;
  canvas.height = rows * TILE;
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, canvas.width, canvas.height); // RGBA: transparent gaps stay transparent

  const uv = {};
  const W = canvas.width, H = canvas.height;
  const iu = 0.5 / W, iv = 0.5 / H; // half-texel inset against edge bleeding
  names.forEach((name, i) => {
    const col = i % COLS, row = (i / COLS) | 0;
    g.save();
    g.translate(col * TILE, row * TILE);
    g.beginPath(); g.rect(0, 0, TILE, TILE); g.clip();
    PAINTERS[name](g, mulberry32(SEED ^ (0xa11a5 + i * 0x9e37))); // own rng per tile
    g.restore();
    const u0 = col * TILE / W, u1 = (col + 1) * TILE / W;
    const vTop = 1 - row * TILE / H;      // WebGL v at the tile's canvas-top edge
    const vBot = 1 - (row + 1) * TILE / H;
    uv[name] = [u0 + iu, vTop - iv, u1 - iu, vBot + iv]; // [u0,v0,u1,v1], v0 = TOP
  });

  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  return { texture, uv };
}

// Standalone 16x16 canvas of one tile, same seed as in the atlas (HUD icons).
export function tileCanvas(name) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = TILE;
  const g = canvas.getContext('2d');
  PAINTERS[name](g, mulberry32(SEED ^ (0xa11a5 + TILE_NAMES.indexOf(name) * 0x9e37)));
  return canvas;
}
