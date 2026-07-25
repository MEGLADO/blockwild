// world/worldgen.js — seeded terrain/biome/tree/ore/cave generation. DOM-free (node tests).
// heightAt/biomeAt are pure so spawn logic (main.js) and M2 physics can query terrain
// without generating chunks. M5: hash-placed ore veins by depth (see ORES below).
// M7: caves/caverns/ravines carve AIR into STONE only, after the base pass and
// before ores (so cave walls expose ore). setWorldSeed (title screen) recreates
// the noise fields; all passes are pure functions of position + SEED afterwards.

import { SEED, setSeed, SEA_LEVEL, CHUNK_X, CHUNK_Z, WORLD_H } from '../core/config.js';
import { SimplexNoise } from '../core/noise.js';
import { hash2, hash3 } from '../core/rng.js';
import { clamp } from '../core/math.js';
import { BLOCK } from './blocks.js';

let contNoise, tempNoise, humNoise, detailNoise, mountNoise;
let caveNoiseA, caveNoiseB, cavernNoise, ravineNoise;
let TREE_SEED = 0;

export function setWorldSeed(s) {
  setSeed(s);
  contNoise = new SimplexNoise(SEED ^ 0x1a2b);
  tempNoise = new SimplexNoise(SEED ^ 0x3c4d);
  humNoise = new SimplexNoise(SEED ^ 0x5e6f);
  detailNoise = new SimplexNoise(SEED ^ 0x7788);
  mountNoise = new SimplexNoise(SEED ^ 0x99aa);
  caveNoiseA = new SimplexNoise(SEED ^ 0xca5e);
  caveNoiseB = new SimplexNoise(SEED ^ 0xca7e);
  cavernNoise = new SimplexNoise(SEED ^ 0xcace);
  ravineNoise = new SimplexNoise(SEED ^ 0x7a7e);
  TREE_SEED = SEED ^ 0x7ee5;
}
setWorldSeed(SEED); // default 1337 (tests rely on it)

const OCEAN_T = -0.18;   // continentality below -> ocean
const MOUNT_T = 0.38;    // continentality above -> mountains
const SNOW_Y = 82;       // above this height the top block is snow

function climate(x, z) {
  return {
    cont: contNoise.fbm2(x * 0.0022, z * 0.0022, 4),
    temp: tempNoise.fbm2(x * 0.004 + 31.7, z * 0.004 + 31.7, 3),
    hum: humNoise.fbm2(x * 0.005 - 17.3, z * 0.005 - 17.3, 3),
  };
}

function biomeFromClimate({ cont, temp, hum }) {
  if (cont < OCEAN_T) return 'ocean';
  if (cont > MOUNT_T) return 'mountains';
  if (temp > 0.25 && hum < 0.05) return 'desert';
  if (hum > 0.12) return 'forest';
  return 'plains';
}

function heightFromClimate({ cont }, biome, x, z) {
  const detail = detailNoise.fbm2(x * 0.018, z * 0.018, 3) * 4;
  let h;
  if (biome === 'ocean') {
    h = 26 + cont * 12 + detail;            // always below SEA_LEVEL
  } else if (biome === 'mountains') {
    const r = 1 - Math.abs(mountNoise.noise2(x * 0.012, z * 0.012)); // ridged 0..1
    const m = clamp((cont - MOUNT_T) / 0.25, 0, 1);                 // biome mask
    h = 33 + detail + r * r * 58 * m;       // peaks ~95
  } else {
    h = 32 + cont * 8 + detail;             // gentle plains/forest/desert
  }
  return clamp(Math.floor(h), 4, WORLD_H - 8);
}

export function biomeAt(x, z) {
  return biomeFromClimate(climate(x, z));
}

export function heightAt(x, z) {
  const c = climate(x, z);
  return heightFromClimate(c, biomeFromClimate(c), x, z);
}

// Deterministic per-column tree decision (agrees across chunk borders).
// Returns trunk height (4..6) or 0 for no tree.
function treeAt(x, z, biome, h) {
  if (biome !== 'forest' && biome !== 'plains') return 0;
  if (h <= SEA_LEVEL || h > SNOW_Y) return 0;
  const density = biome === 'forest' ? 0.02 : 0.003;
  if (hash2(TREE_SEED, x, z) >= density) return 0;
  return 4 + Math.floor(hash2(TREE_SEED ^ 0x11, x, z) * 3);
}

function setLocal(chunk, lx, y, lz, id) {
  if (lx < 0 || lx >= CHUNK_X || lz < 0 || lz >= CHUNK_Z || y < 0 || y >= WORLD_H) return;
  chunk.set(lx, y, lz, id);
}

// M5 ore veins (caves are M7). Per-cell origin decisions are pure position
// hashes (content-independent) over an extended region wider than the maximum
// vein walk drift, so borders agree across chunks; stamps clip to this chunk
// and replace STONE only. Rarity/depth: coal <90, iron <48, gold <24, diamond <14.
const ORES = [
  { id: BLOCK.COAL_ORE, seed: 0xc0a1, maxY: 90, vein: 6, p: 1 / 180 },
  { id: BLOCK.IRON_ORE, seed: 0x1207, maxY: 48, vein: 4, p: 1 / 400 },
  { id: BLOCK.GOLD_ORE, seed: 0x901d, maxY: 24, vein: 3, p: 1 / 800 },
  { id: BLOCK.DIAMOND_ORE, seed: 0xd1a0, maxY: 14, vein: 2, p: 1 / 1400 },
];
const ORE_MARGIN = 6; // > max vein walk drift (vein-1 steps)

function stampVein(chunk, ox, oy, oz, ore) {
  const x0 = chunk.cx * CHUNK_X, z0 = chunk.cz * CHUNK_Z;
  let x = ox, y = oy, z = oz;
  for (let k = 0; k < ore.vein; k++) {
    const lx = x - x0, lz = z - z0;
    if (lx >= 0 && lx < CHUNK_X && lz >= 0 && lz < CHUNK_Z && y >= 1 && y < WORLD_H &&
        chunk.get(lx, y, lz) === BLOCK.STONE) {
      chunk.set(lx, y, lz, ore.id);
    }
    x += Math.floor(hash3(SEED ^ ore.seed ^ 0x5e01, ox + k, oy, oz) * 3) - 1;
    y += Math.floor(hash3(SEED ^ ore.seed ^ 0x5e02, ox, oy + k, oz) * 3) - 1;
    z += Math.floor(hash3(SEED ^ ore.seed ^ 0x5e03, ox, oy, oz + k) * 3) - 1;
  }
}

function generateOres(chunk) {
  const x0 = chunk.cx * CHUNK_X, z0 = chunk.cz * CHUNK_Z;
  const W = CHUNK_X + 2 * ORE_MARGIN, D = CHUNK_Z + 2 * ORE_MARGIN;
  for (const ore of ORES) {
    for (let rz = 0; rz < D; rz++) {
      for (let rx = 0; rx < W; rx++) {
        const x = x0 - ORE_MARGIN + rx, z = z0 - ORE_MARGIN + rz;
        for (let y = 1; y < ore.maxY; y++) {
          if (hash3(SEED ^ ore.seed, x, y, z) < ore.p) stampVein(chunk, x, y, z, ore);
        }
      }
    }
  }
}

// M7 caves/caverns/ravines. All three carve AIR into STONE only (never
// dirt/sand/gravel/water/topsoil — ocean floors and beaches stay sealed;
// mountainside openings through stone are fine and desirable). Everything is
// a pure position hash/noise, so chunk borders agree without margin scans.
const CAVE_MIN_Y = 6, CAVE_MAX_Y = 126;
const CAVERN_MIN_Y = 8, CAVERN_MAX_Y = 40;

// Ravine: rare per 8-chunk region, a wandering 2D ridge; returns the top y of
// the gash (carve y in [8, top]) or 0. Width comes from the ridge threshold.
function ravineTop(x, z) {
  const rx = Math.floor(x / 128), rz = Math.floor(z / 128);
  if (hash2(SEED ^ 0x7a11, rx, rz) >= 0.18) return 0;
  const ridge = 1 - Math.abs(ravineNoise.noise2(x * 0.011, z * 0.011));
  if (ridge < 0.93) return 0; // ~3 wide at this noise frequency
  return 68 + Math.floor(hash2(SEED ^ 0x7a12, rx, rz) * 20); // 60-80 deep from y=8
}

function carveCaves(chunk, heights) {
  const x0 = chunk.cx * CHUNK_X, z0 = chunk.cz * CHUNK_Z;
  const W = CHUNK_X + 4;
  for (let lz = 0; lz < CHUNK_Z; lz++) {
    for (let lx = 0; lx < CHUNK_X; lx++) {
      const x = x0 + lx, z = z0 + lz;
      const h = heights[(lz + 2) * W + (lx + 2)];
      const stoneTop = Math.min(CAVE_MAX_Y, h - 4); // base pass: stone below h-4
      if (stoneTop < CAVE_MIN_Y) continue;
      const rav = ravineTop(x, z);
      for (let y = CAVE_MIN_Y; y <= stoneTop; y++) {
        if (chunk.get(lx, y, lz) !== BLOCK.STONE) continue;
        if (y >= CAVERN_MIN_Y && y <= CAVERN_MAX_Y &&
            cavernNoise.noise3(x * 0.045, y * 0.07, z * 0.045) > 0.62) {
          chunk.set(lx, y, lz, BLOCK.AIR); // cavern void
          continue;
        }
        if (Math.abs(caveNoiseA.noise3(x * 0.024, y * 0.045, z * 0.024)) < 0.075 &&
            Math.abs(caveNoiseB.noise3(x * 0.024 + 100, y * 0.045 - 100, z * 0.024)) < 0.075) {
          chunk.set(lx, y, lz, BLOCK.AIR); // spaghetti tunnel
          continue;
        }
        if (rav && y >= 8 && y <= rav) chunk.set(lx, y, lz, BLOCK.AIR); // ravine gash
      }
    }
  }
}

export function generateChunk(chunk) {
  const x0 = chunk.cx * CHUNK_X;
  const z0 = chunk.cz * CHUNK_Z;

  // Climate for a 2-block margin around the chunk so trees rooted outside can
  // overhang into it (checked by every neighbor, so borders agree).
  const W = CHUNK_X + 4;
  const D = CHUNK_Z + 4;
  const heights = new Int16Array(W * D);
  const biomes = new Array(W * D);
  for (let rz = 0; rz < D; rz++) {
    for (let rx = 0; rx < W; rx++) {
      const x = x0 - 2 + rx, z = z0 - 2 + rz;
      const c = climate(x, z);
      const b = biomeFromClimate(c);
      heights[rz * W + rx] = heightFromClimate(c, b, x, z);
      biomes[rz * W + rx] = b;
    }
  }

  // Base terrain pass.
  for (let lz = 0; lz < CHUNK_Z; lz++) {
    for (let lx = 0; lx < CHUNK_X; lx++) {
      const x = x0 + lx, z = z0 + lz;
      const i = (lz + 2) * W + (lx + 2);
      const h = heights[i], biome = biomes[i];
      const underwater = h < SEA_LEVEL;
      const ragged = Math.floor(hash2(SEED ^ 0xbed, x, z) * 3);   // bedrock y0..2
      const gravelPatch = hash2(SEED ^ 0x6a1, x, z) < 0.4;
      for (let y = 0; y <= h; y++) {
        let id;
        if (y <= ragged) {
          id = BLOCK.BEDROCK;
        } else if (y <= h - 4) {
          id = BLOCK.STONE;
        } else if (y < h) {
          if (biome === 'desert') id = y >= h - 2 ? BLOCK.SAND : BLOCK.SANDSTONE;
          else if (underwater) id = gravelPatch ? BLOCK.GRAVEL : BLOCK.DIRT;
          else id = BLOCK.DIRT;
        } else {
          if (h > SNOW_Y) id = BLOCK.SNOW;
          else if (biome === 'desert') id = BLOCK.SAND;
          else if (underwater) id = gravelPatch ? BLOCK.GRAVEL : BLOCK.SAND;
          else if (h <= SEA_LEVEL + 2) id = BLOCK.SAND; // beach
          else id = BLOCK.GRASS;
        }
        chunk.set(lx, y, lz, id);
      }
      for (let y = h + 1; y <= SEA_LEVEL; y++) chunk.set(lx, y, lz, BLOCK.WATER);
    }
  }

  // M7 caves: carve stone to air before ores so cave walls expose ore.
  carveCaves(chunk, heights);

  // M5 ore veins: after the base pass so veins only replace stone.
  generateOres(chunk);

  // Tree pass: origins anywhere in the extended region, stamps clipped to us.
  for (let rz = 0; rz < D; rz++) {
    for (let rx = 0; rx < W; rx++) {
      const i = rz * W + rx;
      const x = x0 - 2 + rx, z = z0 - 2 + rz;
      const trunk = treeAt(x, z, biomes[i], heights[i]);
      if (!trunk) continue;
      const topY = heights[i] + trunk;
      for (let y = heights[i] + 1; y <= topY; y++) {
        setLocal(chunk, x - x0, y, z - z0, BLOCK.OAK_LOG);
      }
      // Leaf blob radius ~2 centered at the top log.
      for (let dy = -2; dy <= 1; dy++) {
        const r = dy >= 0 ? 1 : 2;
        for (let dx = -r; dx <= r; dx++) {
          for (let dz = -r; dz <= r; dz++) {
            if (dx === 0 && dz === 0 && dy <= 0) continue; // trunk space
            if (r === 2 && Math.abs(dx) === 2 && Math.abs(dz) === 2) {
              if (hash2(TREE_SEED ^ 0x1eaf, x + dx + dy * 31, z + dz) < 0.5) continue; // ragged corners
            }
            const lx = x + dx - x0, lz = z + dz - z0, y = topY + dy;
            if (lx < 0 || lx >= CHUNK_X || lz < 0 || lz >= CHUNK_Z || y < 0 || y >= WORLD_H) continue;
            if (chunk.get(lx, y, lz) === BLOCK.AIR) chunk.set(lx, y, lz, BLOCK.OAK_LEAVES);
          }
        }
      }
    }
  }
  return chunk;
}
