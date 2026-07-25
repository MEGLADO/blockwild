// test/run.js — node ESM smoke tests for the DOM-free modules (no deps).
// render/*, ui/* and audio/sfx.js are deliberately NOT imported here (they need
// Three.js, DOM canvas or WebAudio). player/controller.js and the IndexedDB half
// of world/save.js are covered against the minimal stubs built in suites 46-47.
// Run: node test/run.js — exits non-zero on first failed suite.
// Coverage: npx c8 --reporter=text --src src node test/run.js

import { CHUNK_X, CHUNK_Z, WORLD_H, CHUNK_AREA, SEA_LEVEL, SEED } from '../src/core/config.js';
import { mulberry32, hash2 } from '../src/core/rng.js';
import { SimplexNoise } from '../src/core/noise.js';
import { BLOCK, BLOCKS, isWater, isSolid, waterLevel } from '../src/world/blocks.js';
import { Chunk } from '../src/world/chunk.js';
import { World } from '../src/world/world.js';
import { generateChunk, heightAt, biomeAt } from '../src/world/worldgen.js';
import { meshChunk } from '../src/world/mesher.js';
import { lightChunk } from '../src/world/lighting.js';
import {
  DAY_LEN, NIGHT_LEN, CYCLE_LEN, sunElevation, skyFactor, bucket, isNight, clockHHMM,
} from '../src/world/daycycle.js';
import { raycast } from '../src/player/raycast.js';
import { PlayerPhysics, EYE_HEIGHT } from '../src/player/physics.js';
import { Controller } from '../src/player/controller.js';
import { Hotbar } from '../src/gameplay/hotbar.js';
import { Drops } from '../src/gameplay/drops.js';
import { ITEMS, getItem, TIER_SPEED, breakTimeFor, dropFor, slotKey, parseKey } from '../src/gameplay/items.js';
import { PlayerStats, MAX_BREATH } from '../src/gameplay/stats.js';
import { Interaction } from '../src/gameplay/interaction.js';
import { WaterFlow } from '../src/world/waterflow.js';
import { FallingBlocks } from '../src/gameplay/fallingblocks.js';
import { Inventory, STACK_CAP, HOTBAR_SIZE, SLOT_COUNT } from '../src/gameplay/inventory.js';
import { RECIPE_COUNT, matchRecipe, craftOnce, craftAll } from '../src/gameplay/crafting.js';
import { FurnaceManager, fuelSeconds, SMELT } from '../src/gameplay/furnace.js';
import { PlayerXP } from '../src/gameplay/xp.js';
import { Mob, MobManager, MOB_TYPES, dist2D } from '../src/entities/mobs.js';
import { tickAI, hasLOS } from '../src/entities/ai.js';
import { Spawner } from '../src/entities/spawner.js';
import { Projectiles, explode, explosionDamage } from '../src/entities/projectiles.js';
import { attackDamage, pickMobTarget } from '../src/gameplay/combat.js';
import {
  collectSave, applySave, serializeChunk, writeSave, readSave, clearSave, hasSave,
} from '../src/world/save.js';

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.error(`  FAIL ${name}`); }
}
function suite(name) { console.log(`\n${name}`); }

// Stand-in for World in mesher tests: air everywhere outside the chunk,
// full sky light / no block light (the unloaded-chunk accessor defaults).
const stubWorld = { getBlock: () => BLOCK.AIR, getSky: () => 15, getBlk: () => 0 };
// tileUV stand-in: every tile name maps to the full [0,1] square.
const stubUV = new Proxy({}, { get: () => [0, 0, 1, 1] });

// --- 1. rng + noise determinism -------------------------------------------
suite('1. rng + noise determinism');
{
  const a = mulberry32(42), b = mulberry32(42), c = mulberry32(43);
  let sameAB = true, sameAC = false;
  for (let i = 0; i < 100; i++) {
    const va = a(), vb = b(), vc = c();
    if (va !== vb) sameAB = false;
    if (va !== vc) sameAC = true;
  }
  check('mulberry32 same seed -> same stream', sameAB);
  check('mulberry32 different seed -> different stream', sameAC);

  check('hash2 deterministic', hash2(SEED, 12, -34) === hash2(SEED, 12, -34));
  check('hash2 differs across seeds', hash2(1, 12, -34) !== hash2(2, 12, -34));
  const h = hash2(SEED, 7, 7);
  check('hash2 in [0,1)', h >= 0 && h < 1);

  const n1 = new SimplexNoise(99), n2 = new SimplexNoise(99), n3 = new SimplexNoise(100);
  let same12 = true, diff13 = false;
  for (let i = 0; i < 100; i++) {
    const x = i * 0.37 - 20, y = i * 0.11 + 5, z = i * 0.23;
    if (n1.noise2(x, y) !== n2.noise2(x, y) || n1.noise3(x, y, z) !== n2.noise3(x, y, z)) same12 = false;
    if (n1.noise2(x, y) !== n3.noise2(x, y)) diff13 = true;
  }
  check('noise same seed -> same values', same12);
  check('noise different seed -> different values', diff13);
}

// --- 2. noise output range --------------------------------------------------
suite('2. noise range (10k samples)');
{
  const n = new SimplexNoise(SEED);
  let maxAbs2 = 0, maxAbs3 = 0, maxAbsF = 0;
  for (let i = 0; i < 10000; i++) {
    const x = (i % 100) * 0.173 - 8, y = ((i / 100) | 0) * 0.191 - 8, z = i * 0.037;
    maxAbs2 = Math.max(maxAbs2, Math.abs(n.noise2(x, y)));
    maxAbs3 = Math.max(maxAbs3, Math.abs(n.noise3(x, y, z)));
    maxAbsF = Math.max(maxAbsF, Math.abs(n.fbm2(x * 0.5, y * 0.5, 4)));
  }
  check(`noise2 within [-1,1] (max ${maxAbs2.toFixed(4)})`, maxAbs2 <= 1.0);
  check(`noise3 within [-1,1] (max ${maxAbs3.toFixed(4)})`, maxAbs3 <= 1.0);
  check(`fbm2 within [-1,1] (max ${maxAbsF.toFixed(4)})`, maxAbsF <= 1.0);
  check('noise2 not degenerate (max > 0.5)', maxAbs2 > 0.5);
}

// --- 3. worldgen determinism ------------------------------------------------
suite('3. worldgen determinism');
{
  const c1 = generateChunk(new Chunk(0, 0));
  const c2 = generateChunk(new Chunk(0, 0));
  check('chunk (0,0) generates identical bytes twice', Buffer.from(c1.data).equals(Buffer.from(c2.data)));
  check('heightAt is pure', heightAt(123, -456) === heightAt(123, -456));
  check('biomeAt returns a known biome',
    ['ocean', 'plains', 'forest', 'desert', 'mountains'].includes(biomeAt(0, 0)));
}

// --- 4. bedrock + height bounds ---------------------------------------------
suite('4. bedrock at y=0, nothing above y=127');
{
  let bedrockOK = true, boundsOK = true;
  for (let cz = -2; cz <= 2; cz++) {
    for (let cx = -2; cx <= 2; cx++) {
      const chunk = generateChunk(new Chunk(cx, cz));
      for (let lz = 0; lz < CHUNK_Z; lz++) {
        for (let lx = 0; lx < CHUNK_X; lx++) {
          if (chunk.get(lx, 0, lz) !== BLOCK.BEDROCK) bedrockOK = false;
          let top = -1;
          for (let y = WORLD_H - 1; y >= 0; y--) {
            if (chunk.get(lx, y, lz) !== BLOCK.AIR) { top = y; break; }
          }
          if (top < 3 || top >= WORLD_H) boundsOK = false; // terrain exists, within range
        }
      }
    }
  }
  check('every sampled column has bedrock at y=0', bedrockOK);
  check('terrain exists and stays below y=128', boundsOK);
}

// --- 5. water exists near spawn ---------------------------------------------
suite('5. water at sea level within chunk radius 4');
{
  let found = 0;
  for (let cz = -4; cz <= 4 && !found; cz++) {
    for (let cx = -4; cx <= 4 && !found; cx++) {
      const chunk = generateChunk(new Chunk(cx, cz));
      for (let lz = 0; lz < CHUNK_Z && !found; lz++) {
        for (let lx = 0; lx < CHUNK_X && !found; lx++) {
          if (chunk.get(lx, SEA_LEVEL, lz) === BLOCK.WATER) found++;
        }
      }
    }
  }
  check('found water block at y=SEA_LEVEL', found >= 1);
}

// --- 6. trees exist ----------------------------------------------------------
suite('6. oak trees within chunk radius 8');
{
  let logs = 0;
  for (let cz = -8; cz <= 8 && !logs; cz++) {
    for (let cx = -8; cx <= 8 && !logs; cx++) {
      const chunk = generateChunk(new Chunk(cx, cz));
      for (let i = 0; i < chunk.data.length; i++) {
        if (chunk.data[i] === BLOCK.OAK_LOG) { logs++; break; }
      }
    }
  }
  check('found at least one oak_log', logs >= 1);
}

// --- 7. mesher correctness ----------------------------------------------------
suite('7. mesher');
{
  // (a) fully solid chunk -> exterior faces only:
  // top+bottom 2*16*16 + four sides 4*16*128 = 8704 faces -> 52224 indices.
  const solid = new Chunk(0, 0);
  solid.data.fill(BLOCK.STONE);
  const ms = meshChunk(solid, stubWorld, stubUV);
  const expectedFaces = 2 * CHUNK_X * CHUNK_Z + 4 * CHUNK_X * WORLD_H;
  check(`solid chunk index count (${ms.opaque.indices.length} === ${expectedFaces * 6})`,
    ms.opaque.indices.length === expectedFaces * 6);
  check('solid chunk vertex count matches faces',
    ms.opaque.positions.length === expectedFaces * 4 * 3);
  check('solid chunk produces no water geometry', ms.water.indices.length === 0);

  // (b) empty chunk -> nothing
  const me = meshChunk(new Chunk(0, 0), stubWorld, stubUV);
  check('empty chunk -> 0 opaque indices', me.opaque.indices.length === 0);
  check('empty chunk -> 0 water indices', me.water.indices.length === 0);

  // (c) real terrain -> consistent arrays (quads: 4 verts + 6 indices per face)
  const real = meshChunk(generateChunk(new Chunk(0, 0)), stubWorld, stubUV);
  for (const [label, b] of [['opaque', real.opaque], ['water', real.water]]) {
    check(`${label}: whole quads (positions % 12 == 0)`, b.positions.length % 12 === 0);
    check(`${label}: normals == positions`, b.normals.length === b.positions.length);
    check(`${label}: uvs match vertex count`, b.uvs.length === (b.positions.length / 3) * 2);
    check(`${label}: colors == positions`, b.colors.length === b.positions.length);
    check(`${label}: indices % 3 == 0`, b.indices.length % 3 === 0);
    check(`${label}: 6 indices per quad`, b.indices.length === (b.positions.length / 12) * 6);
  }
  check('real terrain emits faces', real.opaque.indices.length > 0);
}

// --- 8. raycast --------------------------------------------------------------
suite('8. raycast (voxel DDA)');
{
  // Floor plane at y=10, stone wall at x=5, water curtain at x=3.
  const rw = {
    getBlock(x, y, z) {
      if (y === 10) return BLOCK.STONE;
      if (x === 5 && y >= 0 && y <= 15) return BLOCK.STONE;
      if (x === 3 && y >= 0 && y <= 15) return BLOCK.WATER;
      return BLOCK.AIR;
    },
  };
  const down = raycast(rw, { x: 0.5, y: 14.5, z: 0.5 }, { x: 0, y: -1, z: 0 });
  check('straight down hits surface with +Y normal',
    down && down.y === 10 && down.nx === 0 && down.ny === 1 && down.nz === 0 && down.block === BLOCK.STONE);

  const wallOnly = {
    getBlock(x, y, z) {
      if (x === 5 && y >= 0 && y <= 15) return BLOCK.STONE;
      return BLOCK.AIR;
    },
  };
  const px = raycast(wallOnly, { x: 0.5, y: 12.5, z: 0.5 }, { x: 1, y: 0, z: 0 });
  check('axis-parallel +X ray hits wall with -X normal',
    px && px.x === 5 && px.nx === -1 && px.ny === 0 && px.nz === 0);
  const nx = raycast(wallOnly, { x: 10.5, y: 12.5, z: 0.5 }, { x: -1, y: 0, z: 0 });
  check('negative-direction ray hits wall with +X normal',
    nx && nx.x === 5 && nx.nx === 1 && nx.ny === 0 && nx.nz === 0);

  const through = raycast(rw, { x: 0.5, y: 12.5, z: 0.5 }, { x: 1, y: 0, z: 0 });
  check('ray ignores water, hits solid behind it',
    through && through.x === 5 && through.block === BLOCK.STONE);

  check('no-hit ray returns null',
    raycast(rw, { x: 0.5, y: 12.5, z: 0.5 }, { x: 0, y: 1, z: 0 }) === null);
  check('reach limit respected',
    raycast(rw, { x: 0.5, y: 12.5, z: 0.5 }, { x: 1, y: 0, z: 0 }, 2) === null);

  const wallZ = {
    getBlock(x, y, z) {
      if (z === 4 && y >= 0 && y <= 15) return BLOCK.STONE;
      return BLOCK.AIR;
    },
  };
  const pz = raycast(wallZ, { x: 0.5, y: 12.5, z: 0.5 }, { x: 0, y: 0, z: 1 });
  const nz = raycast(wallZ, { x: 0.5, y: 12.5, z: 9.5 }, { x: 0, y: 0, z: -1 });
  check('axis-parallel Z rays hit with the matching normal',
    pz && pz.z === 4 && pz.nz === -1 && pz.nx === 0 &&
    nz && nz.z === 4 && nz.nz === 1);
  check('Z-major ray stops at the reach limit',
    raycast(wallZ, { x: 0.5, y: 12.5, z: 0.5 }, { x: 0, y: 0, z: 1 }, 2) === null);
}

// --- 9. physics ---------------------------------------------------------------
suite('9. physics (AABB vs voxels)');
{
  const ground = { isSolidForPhysics: (x, y, z) => y < 10 };
  const p1 = new PlayerPhysics(ground, { x: 0.5, y: 15, z: 0.5 });
  for (let i = 0; i < 240; i++) p1.update(1 / 60, {});
  check('falls and lands onGround', p1.onGround === true);
  check('feet rest exactly on platform top', p1.pos.y === 10);

  const wallW = { isSolidForPhysics: (x, y, z) => y < 10 || (x >= 5 && y < 20) };
  const p2 = new PlayerPhysics(wallW, { x: 0.5, y: 10, z: 0.5 });
  for (let i = 0; i < 120; i++) p2.update(1 / 60, { x: 1 });
  check('wall stops horizontal movement at contact', p2.pos.x > 4 && p2.pos.x <= 4.7 + 1e-9);

  const edgeW = { isSolidForPhysics: (x, y, z) => y < 10 && x < 5 };
  const p3 = new PlayerPhysics(edgeW, { x: 4.5, y: 10, z: 0.5 });
  for (let i = 0; i < 240; i++) p3.update(1 / 60, { x: 1 });
  check('walking off an edge falls', p3.pos.y < 10);

  const w = new World(); // nothing loaded
  check('unloaded chunk is solid for physics', w.isSolidForPhysics(1000, 50, 1000) === true);
  check('y<0 solid, y>127 non-solid',
    w.isSolidForPhysics(0, -1, 0) === true && w.isSolidForPhysics(0, 128, 0) === false);
  w.chunks.set('0,0', generateChunk(new Chunk(0, 0)));
  check('loaded chunk defers to block solidity',
    w.isSolidForPhysics(3, 0, 3) === true && w.isSolidForPhysics(3, 120, 3) === false);

  const ceilW = { isSolidForPhysics: (x, y, z) => y < 10 || y >= 13 }; // 1.2 above head
  const p4 = new PlayerPhysics(ceilW, { x: 0.5, y: 10, z: 0.5 });
  let maxHead = 0, bonked = false;
  for (let i = 0; i < 240; i++) {
    p4.update(1 / 60, { jump: i === 5 }); // jump once onGround is established
    maxHead = Math.max(maxHead, p4.pos.y + 1.8);
    if (p4.vel.y === 0 && p4.pos.y > 10.1 && p4.pos.y < 12.3) bonked = true;
  }
  check('ceiling bonk clamps head at ceiling', maxHead <= 13 + 1e-9);
  check('ceiling bonk zeroes vy mid-jump', bonked);
}

// --- 10. hotbar ----------------------------------------------------------------
suite('10. hotbar');
{
  const h1 = new Hotbar();
  check('starts with 4 wooden tools + 5 block stacks of 64 (M4)',
    h1.slots.slice(0, 4).every((s) => s && s.kind === 'item' && s.count === 1 && s.dur === 60) &&
    h1.slots.slice(4, 9).every((s) => s && s.kind === 'block' && s.count === 64));
  check('starting tools are the wooden set',
    ['wooden_pickaxe', 'wooden_axe', 'wooden_shovel', 'wooden_sword']
      .every((id, i) => h1.slots[i].id === id));
  check('starts with torches instead of leaves (M3)',
    h1.slots.some((s) => s && s.kind === 'block' && s.id === BLOCK.TORCH) &&
    !h1.slots.some((s) => s && s.kind === 'block' && s.id === BLOCK.OAK_LEAVES));
  h1.select(8); h1.removeSelected(34); // dirt -> 30 (M5: cap is 64)
  const stackLeft = h1.addBlock(BLOCK.DIRT, 40);
  check('addBlock stacks up to cap 64, overflow spills into an empty slot',
    h1.slots[8].count === 64 && stackLeft === 0 && h1.slots[9].count === 6);

  const h2 = new Hotbar();
  h2.select(3); h2.removeSelected(64); // empty slot 3 (a tool, count 1)
  const left = h2.addBlock(BLOCK.SNOW, 5);
  check('addBlock fills first empty slot with new id',
    left === 0 && h2.slots[3].kind === 'block' && h2.slots[3].id === BLOCK.SNOW && h2.slots[3].count === 5);

  const h3 = new Hotbar();
  for (const s of h3.slots) if (s && s.kind === 'block') h3.addBlock(s.id, 99); // cap block stacks
  check('full hotbar returns leftover', h3.addBlock(BLOCK.DIAMOND_ORE, 5) === 5);
  check('block stacking never touches tool slots', h3.slots[0].count === 1);

  const h4 = new Hotbar();
  h4.select(2);
  h4.removeSelected(64);
  check('removeSelected empties slot at 0', h4.slots[2] === null);

  const h5 = new Hotbar();
  h5.cycle(-1);
  const wrappedDown = h5.selection === 8;
  h5.select(8); h5.cycle(1);
  check('cycle wraps both directions', wrappedDown && h5.selection === 0);

  const h6 = new Hotbar();
  h6.select(8); h6.removeSelected(64); // empty the dirt slot
  h6.addItem('apple', 3);
  check('addItem stacks food items', h6.slots[8].kind === 'item' && h6.slots[8].count === 3);

  const h7 = new Hotbar();
  for (let i = 9; i < 36; i++) h7.slots[i] = { kind: 'block', id: BLOCK.STONE, count: 64 }; // fill main
  check('addItem tool needs an empty slot (returns leftover)', h7.addItem('iron_pickaxe') === 1);

  const h8 = new Hotbar();
  h8.select(0);
  h8.damageSelectedTool();
  check('damageSelectedTool costs 1 durability', h8.slots[0].dur === 59);
}

// --- 11. drops ------------------------------------------------------------------
suite('11. drops');
{
  const dw = { isSolidForPhysics: (x, y, z) => y < 10 };
  const far = { x: 100, y: 0, z: 100 };

  const d1 = new Drops(dw);
  d1.spawn(BLOCK.STONE, 0.5, 15, 0.5);
  for (let i = 0; i < 300; i++) d1.update(1 / 60, far, null);
  check('drop falls and rests on ground',
    d1.list.length === 1 && Math.abs(d1.list[0].pos.y - 10.15) < 1e-9 && d1.list[0].vel.y === 0);

  const d2 = new Drops(dw);
  d2.spawn(BLOCK.STONE, 0.5, 10.15, 0.5);
  d2.list[0].vel = { x: 0, y: 0, z: 0 }; // deterministic: no initial drift
  d2.update(1 / 60, { x: 1.5, y: 10, z: 0.5 }, null); // age < 0.5 arm time
  check('no magnet before arm time', d2.list[0].vel.x === 0 && d2.list[0].age < 0.5);
  d2.list[0].age = 1; // armed
  d2.update(1 / 60, { x: 1.5, y: 10, z: 0.5 }, null); // dist ~1.25 < 1.6
  check('magnet accelerates toward player inside 1.6', d2.list[0].vel.x > 0);

  const d3 = new Drops(dw);
  const collected = [];
  const stubHotbar = { addBlock: (id, n) => { collected.push([id, n]); return 0; } };
  d3.spawn(BLOCK.COBBLESTONE, 0.5, 10.15, 0.5);
  d3.list[0].age = 1;
  d3.update(1 / 60, { x: 0.5, y: 9.8, z: 0.5 }, stubHotbar); // dist ~0.55 < 0.6
  check('collect inside 0.6 calls addBlock and removes drop',
    d3.list.length === 0 && collected.length === 1 && collected[0][0] === BLOCK.COBBLESTONE);

  const d4 = new Drops(dw);
  d4.spawn(BLOCK.DIRT, 0.5, 10.15, 0.5);
  d4.list[0].age = 61;
  d4.update(1 / 60, far, null);
  check('despawn after 60s', d4.list.length === 0);
}

// --- 12. block registry fields ----------------------------------------------------
suite('12. block registry hardness/drops');
{
  check('every block has hardness >= 0 (or Infinity)',
    BLOCKS.every((b) => typeof b.hardness === 'number' && b.hardness >= 0));
  check('every drops field is null or a valid block id',
    BLOCKS.every((b) => b.drops === null || (Number.isInteger(b.drops) && BLOCKS[b.drops] !== undefined)));
  check('spot checks: stone->cobblestone, grass->dirt, bedrock unbreakable',
    BLOCKS[BLOCK.STONE].drops === BLOCK.COBBLESTONE &&
    BLOCKS[BLOCK.GRASS].drops === BLOCK.DIRT &&
    BLOCKS[BLOCK.BEDROCK].drops === null &&
    BLOCKS[BLOCK.BEDROCK].hardness === Infinity);
}

// --- M3 helpers ----------------------------------------------------------------
// Flat test chunk: solid `id` up to and including topY, air above.
function flatChunk(cx, cz, topY = 40, id = BLOCK.STONE) {
  const c = new Chunk(cx, cz);
  c.data.fill(id, 0, (topY + 1) * CHUNK_AREA);
  return c;
}
const skyAt = (c, lx, y, lz) => c.sky[y * CHUNK_AREA + lz * CHUNK_X + lx];
const blkAt = (c, lx, y, lz) => c.blk[y * CHUNK_AREA + lz * CHUNK_X + lx];
function worldWith(...chunks) {
  const w = new World();
  for (const c of chunks) w.chunks.set(c.cx + ',' + c.cz, c);
  return w;
}
// Inclusive stone shell (walls + floor + ceiling).
function buildBox(c, x0, y0, z0, x1, y1, z1, id) {
  for (let y = y0; y <= y1; y++) {
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        if (x === x0 || x === x1 || y === y0 || y === y1 || z === z0 || z === z1) c.set(x, y, z, id);
      }
    }
  }
}

// --- 13. daycycle -----------------------------------------------------------------
suite('13. daycycle');
{
  check('cycle is 20 minutes', DAY_LEN === 600 && NIGHT_LEN === 600 && CYCLE_LEN === 1200);
  check('skyFactor == 1 at noon', Math.abs(skyFactor(DAY_LEN / 2) - 1) < 1e-9);
  check('skyFactor <= 0.2 at midnight', skyFactor(DAY_LEN + NIGHT_LEN / 2) <= 0.2);
  let mono = true;
  for (let t = DAY_LEN / 2; t < DAY_LEN + NIGHT_LEN / 2; t += 25) {
    if (skyFactor(t) < skyFactor(t + 25) - 1e-9) mono = false;
  }
  check('skyFactor monotonic-ish from noon to midnight', mono);
  let quantized = true;
  for (let t = 0; t < CYCLE_LEN; t += 37) {
    const b = bucket(skyFactor(t), 32);
    if (Math.abs(b * 32 - Math.round(b * 32)) > 1e-9) quantized = false;
  }
  check('bucket() quantizes to 32 levels',
    quantized && bucket(0, 32) === 0 && bucket(1, 32) === 1);
  check('isNight boundaries',
    !isNight(0) && !isNight(DAY_LEN - 1) && isNight(DAY_LEN) && isNight(CYCLE_LEN - 1));
  check('clock maps sunrise->06:00, noon->12:00',
    clockHHMM(0) === '06:00' && clockHHMM(DAY_LEN / 2) === '12:00');
}

// --- 14. lighting: sky flood fill ---------------------------------------------------
suite('14. lighting: sky flood fill');
{
  const c1 = flatChunk(0, 0, 40);
  lightChunk(worldWith(c1), c1);
  check('open platform: sky 15 one above surface', skyAt(c1, 8, 41, 8) === 15);
  check('open platform: sky 0 inside solid stone', skyAt(c1, 8, 20, 8) === 0);

  const c2 = flatChunk(0, 0, 40);
  for (let z = 6; z <= 10; z++) for (let x = 6; x <= 10; x++) c2.set(x, 60, z, BLOCK.STONE);
  lightChunk(worldWith(c2), c2);
  check('under floating platform: sky below < 15', skyAt(c2, 8, 41, 8) < 15);
  check('shade falls off with distance from platform edge',
    skyAt(c2, 6, 41, 8) > skyAt(c2, 7, 41, 8) && skyAt(c2, 7, 41, 8) > skyAt(c2, 8, 41, 8));
  check('above the platform is full sky', skyAt(c2, 8, 61, 8) === 15);

  const c3 = flatChunk(0, 0, 40);
  buildBox(c3, 4, 41, 4, 11, 47, 11, BLOCK.STONE);
  lightChunk(worldWith(c3), c3);
  check('sealed box interior: sky 0', skyAt(c3, 8, 44, 8) === 0);

  // timing info for the M3 report (lightChunk must stay in the ~1-3ms range)
  const rc = generateChunk(new Chunk(0, 0));
  const rw = worldWith(rc);
  let best = Infinity;
  for (let i = 0; i < 5; i++) {
    const s = performance.now();
    lightChunk(rw, rc);
    best = Math.min(best, performance.now() - s);
  }
  console.log(`  info lightChunk on generated terrain: best of 5 = ${best.toFixed(2)}ms`);
  check('lightChunk well under frame budget (<50ms)', best < 50);
}

// --- 15. lighting: torch flood fill ---------------------------------------------------
suite('15. lighting: torch flood fill');
{
  const c1 = flatChunk(0, 0, 20);
  c1.set(0, 21, 8, BLOCK.TORCH);
  lightChunk(worldWith(c1), c1);
  check('torch cell has its emits level', blkAt(c1, 0, 21, 8) === 14);
  check('torch light is -1 one cell away', blkAt(c1, 1, 21, 8) === 13);
  check('torch light falls to 0 within 15 cells',
    blkAt(c1, 13, 21, 8) === 1 && blkAt(c1, 14, 21, 8) === 0);

  // cross-chunk: torch 2 cells from the +X border lights the neighbor chunk
  const a = flatChunk(0, 0, 20), b = flatChunk(1, 0, 20);
  a.set(14, 21, 8, BLOCK.TORCH);
  const w = worldWith(a, b);
  lightChunk(w, a);
  lightChunk(w, b);
  check('torch lights cells across a chunk border',
    w.getBlk(15, 21, 8) === 13 && w.getBlk(16, 21, 8) === 12 && w.getBlk(17, 21, 8) === 11);

  const c3 = flatChunk(0, 0, 40);
  buildBox(c3, 4, 41, 4, 11, 47, 11, BLOCK.STONE);
  c3.set(8, 44, 8, BLOCK.TORCH);
  lightChunk(worldWith(c3), c3);
  check('sealed box: torch lights interior',
    blkAt(c3, 8, 44, 8) === 14 && blkAt(c3, 5, 44, 8) > 0);
  check('sealed box: torch light does not leak through walls', blkAt(c3, 12, 41, 8) === 0);
}

// --- 16. lighting: relight on setBlock edit -------------------------------------------
suite('16. lighting: relight on setBlock edit');
{
  const c = flatChunk(0, 0, 40);
  const w = worldWith(c);
  lightChunk(w, c);
  check('column is open before the edit', w.getSky(8, 41, 8) === 15);
  w.setBlock(8, 60, 8, BLOCK.STONE);
  check('block placed in a lit column removes sky light below it',
    w.getSky(8, 41, 8) < 15 && w.getSky(8, 59, 8) < 15);
  w.setBlock(8, 60, 8, BLOCK.AIR);
  check('removing the block restores full sky light', w.getSky(8, 41, 8) === 15);

  w.setBlock(8, 41, 8, BLOCK.TORCH);
  check('placing a torch relights block light',
    w.getBlk(8, 41, 8) === 14 && w.getBlk(9, 41, 8) === 13);
  w.setBlock(8, 41, 8, BLOCK.AIR);
  check('breaking the torch clears its light', w.getBlk(8, 41, 8) === 0);
}

// --- 17. mesher: baked light ------------------------------------------------------------
suite('17. mesher: baked light');
{
  const c = flatChunk(0, 0, 40);
  c.set(8, 41, 8, BLOCK.TORCH);
  const w = worldWith(c);
  lightChunk(w, c);

  const night = meshChunk(c, w, stubUV, 0.15);
  let mx = -1, mn = Infinity;
  for (const v of night.opaque.colors) { if (v > mx) mx = v; if (v < mn) mn = v; }
  check('night bake: vertices near the torch are brighter than far ones', mx > mn);

  const day = meshChunk(c, w, stubUV, 1.0);
  let daySum = 0, nightSum = 0;
  for (const v of day.opaque.colors) daySum += v;
  for (const v of night.opaque.colors) nightSum += v;
  check('skyFactor 0.15 bakes darker than 1.0', nightSum < daySum);

  const lone = new Chunk(0, 0);
  lone.set(8, 50, 8, BLOCK.TORCH);
  const cross = meshChunk(lone, stubWorld, stubUV, 1.0);
  check('cross-model torch emits 2 quads x 2 windings',
    cross.opaque.indices.length === 24 && cross.opaque.positions.length === 48);
  check('cross-model torch emits no water geometry', cross.water.indices.length === 0);
}

// --- 18. torch registry + raycast targeting ---------------------------------------------
suite('18. torch registry + raycast targeting');
{
  const t = BLOCKS[BLOCK.TORCH];
  check('torch is id 19, non-solid, non-opaque',
    BLOCK.TORCH === 19 && t.solid === false && t.opaque === false);
  check('torch emits 14, drops itself, cross model, targetable',
    t.emits === 14 && t.drops === BLOCK.TORCH && t.model === 'cross' && t.targetable === true);
  check('targetable = solid blocks + torch only',
    BLOCKS.every((b) => b.targetable === (b.solid || b.id === BLOCK.TORCH)));

  const tw = {
    getBlock(x, y, z) {
      if (x === 3 && y === 10 && z === 0) return BLOCK.TORCH;
      return BLOCK.AIR;
    },
  };
  const hit = raycast(tw, { x: 0.5, y: 10.5, z: 0.5 }, { x: 1, y: 0, z: 0 });
  check('raycast hits a torch',
    hit !== null && hit.x === 3 && hit.block === BLOCK.TORCH && hit.nx === -1);
}

// --- M4 helpers ----------------------------------------------------------------
// Minimal in-memory world with the surface the M4 systems use:
// getBlock/setBlock (+onBlockChanged hook) and isSolidForPhysics.
// opts.solidBelow: y below this reads as (uneditable) stone.
// M6: bulkSet (explosions) and light accessors (mob spawning).
class MapWorld {
  constructor(opts = {}) {
    this.map = new Map();
    this.solidBelow = opts.solidBelow ?? -1;
    this.skyLight = opts.skyLight ?? 15;
    this.blkLight = opts.blkLight ?? 0;
    this.onBlockChanged = null;
  }
  getBlock(x, y, z) {
    if (y < this.solidBelow) return BLOCK.STONE;
    return this.map.get(x + ',' + y + ',' + z) ?? BLOCK.AIR;
  }
  setBlock(x, y, z, id) {
    const prev = this.getBlock(x, y, z);
    const k = x + ',' + y + ',' + z;
    if (id === BLOCK.AIR) this.map.delete(k); else this.map.set(k, id);
    if (this.onBlockChanged && prev !== id) this.onBlockChanged(x, y, z, prev, id);
    return true;
  }
  bulkSet(edits) {
    const touched = new Set();
    for (const e of edits) {
      this.setBlock(e.x, e.y, e.z, e.id);
      touched.add(Math.floor(e.x / 16) + ',' + Math.floor(e.z / 16));
    }
    return touched.size;
  }
  getSky() { return this.skyLight; }
  getBlk() { return this.blkLight; }
  isSolidForPhysics(x, y, z) { return isSolid(this.getBlock(x, y, z)); }
}

// --- 19. items registry -----------------------------------------------------------
suite('19. items registry');
{
  const all = Object.values(ITEMS);
  check('every item has id/name/tile', all.every((d) => d.id && d.name && typeof d.tile === 'string'));
  const tools = all.filter((d) => d.tool);
  check('16 tools, each with tool+tier+durability',
    tools.length === 16 && tools.every((d) => d.tier >= 1 && d.durability > 0));
  check('apple is food +4 and not a tool', getItem('apple').food === 4 && !getItem('apple').tool);
  check('tier speeds are 1/2/4/6/8', TIER_SPEED.join(',') === '1,2,4,6,8');
  check('durability ladder 60/132/251/1562',
    getItem('wooden_pickaxe').durability === 60 &&
    getItem('stone_axe').durability === 132 &&
    getItem('iron_shovel').durability === 251 &&
    getItem('diamond_sword').durability === 1562);
  check('tool tiers are wood1/stone2/iron3/diamond4',
    getItem('wooden_sword').tier === 1 && getItem('stone_sword').tier === 2 &&
    getItem('iron_sword').tier === 3 && getItem('diamond_sword').tier === 4);
}

// --- 20. tool speed + drop rules ----------------------------------------------------
suite('20. tool speed + drop rules');
{
  const hand = null;
  const woodPick = { kind: 'item', id: 'wooden_pickaxe', count: 1, dur: 60 };
  const stonePick = { kind: 'item', id: 'stone_pickaxe', count: 1, dur: 132 };
  const woodAxe = { kind: 'item', id: 'wooden_axe', count: 1, dur: 60 };
  check('stone by hand takes full hardness (4s)', breakTimeFor(BLOCK.STONE, hand) === 4);
  check('wooden pickaxe mines stone at speed 2 (2s)', breakTimeFor(BLOCK.STONE, woodPick) === 2);
  check('stone pickaxe mines stone at speed 4 (1s)', breakTimeFor(BLOCK.STONE, stonePick) === 1);
  check('mismatched tool gets no speed bonus', breakTimeFor(BLOCK.STONE, woodAxe) === 4);
  check('block slot counts as hand', breakTimeFor(BLOCK.STONE, { kind: 'block', id: BLOCK.TORCH, count: 1 }) === 4);
  check('stone drops nothing by hand (minTier 1)', dropFor(BLOCK.STONE, hand) === null);
  check('stone drops cobblestone with wooden pickaxe', dropFor(BLOCK.STONE, woodPick) === 'block:4');
  check('iron_ore: wooden pickaxe fails, stone pickaxe works',
    dropFor(BLOCK.IRON_ORE, woodPick) === null && dropFor(BLOCK.IRON_ORE, stonePick) === 'block:14');
  check('minTier 0 blocks drop by hand as before',
    dropFor(BLOCK.DIRT, hand) === 'block:2' && dropFor(BLOCK.GLASS, hand) === 'block:18');
  check('bedrock stays unbreakable with diamond pickaxe',
    breakTimeFor(BLOCK.BEDROCK, { kind: 'item', id: 'diamond_pickaxe', count: 1, dur: 1562 }) === Infinity);
}

// --- 21. interaction: tools, durability, eating ---------------------------------------
suite('21. interaction: tools, durability, eating');
{
  function rig() {
    const w = new MapWorld({ solidBelow: 10 });
    w.setBlock(0, 10, 0, BLOCK.STONE);
    const hotbar = new Hotbar();
    const drops = { spawned: [], spawn(id, x, y, z) { this.spawned.push(id); } };
    const stats = new PlayerStats();
    const player = { pos: { x: 0.5, y: 11.5, z: 0.5 } };
    const it = new Interaction(w, hotbar, drops, player, stats);
    const eye = { x: 0.5, y: 11.5, z: 0.5 }, down = { x: 0, y: -1, z: 0 };
    return { w, hotbar, drops, stats, it, eye, down };
  }
  function breakTarget(r, maxTicks) {
    r.it.setBreaking(true);
    let ticks = 0;
    while (r.w.getBlock(0, 10, 0) === BLOCK.STONE && ticks < maxTicks) {
      r.it.update(0.1, r.eye, r.down);
      ticks++;
    }
    r.it.setBreaking(false);
    return ticks;
  }

  {
    const r = rig();
    const ticks = breakTarget(r, 200);
    check('wooden pickaxe breaks stone in ~2s (hardness/speed)',
      r.w.getBlock(0, 10, 0) === BLOCK.AIR && ticks >= 19 && ticks <= 21);
    check('breaking drops cobblestone and costs 1 durability',
      r.drops.spawned.length === 1 && r.drops.spawned[0].kind === 'block' &&
      r.drops.spawned[0].id === BLOCK.COBBLESTONE && r.hotbar.slots[0].dur === 59);
  }
  {
    const r = rig();
    r.hotbar.select(4); // torch stack = no tool -> hand speed, minTier unmet
    const ticks = breakTarget(r, 300);
    check('hand breaks stone slower (~4s) with no drop',
      r.w.getBlock(0, 10, 0) === BLOCK.AIR && ticks >= 38 && ticks <= 42 && r.drops.spawned.length === 0);
  }
  {
    const r = rig();
    r.hotbar.slots[0].dur = 1;
    breakTarget(r, 200);
    check('tool breaks at 0 durability, slot empties', r.hotbar.slots[0] === null);
  }
  {
    const r = rig();
    r.hotbar.select(8); r.hotbar.removeSelected(64); // empty slot 8
    r.hotbar.addItem('apple', 2);
    r.hotbar.select(8);
    r.stats.hunger = 10;
    r.it.setPlacing(true); // first bite
    const afterOne = r.stats.hunger === 14 && r.hotbar.slots[8].count === 1;
    r.it.setPlacing(false);
    r.it.setPlacing(true); // inside the 0.5s cooldown: no-op
    const blocked = r.stats.hunger === 14 && r.hotbar.slots[8].count === 1;
    r.it.setPlacing(false);
    r.it.update(0.6, null, null); // let the cooldown lapse
    r.it.setPlacing(true);
    check('eating: RMB consumes 1 apple for +4 hunger (0.5s cooldown)',
      afterOne && blocked && r.stats.hunger === 18 && r.hotbar.slots[8] === null);
    r.it.setPlacing(false);
  }
  {
    const r = rig();
    r.hotbar.select(0); // wooden pickaxe
    r.it.setPlacing(true);
    r.it.update(0.3, r.eye, r.down);
    check('RMB with a tool selected does nothing',
      r.hotbar.slots[0].dur === 60 && r.w.getBlock(0, 11, 0) === BLOCK.AIR);
    r.it.setPlacing(false);
  }
}

// --- 22. stats: hunger, breath, damage --------------------------------------------------
suite('22. stats: hunger, breath, damage');
{
  const s1 = new PlayerStats();
  for (let i = 0; i < 60; i++) s1.update(1, { sprinting: true });
  check('sprinting drains 1 hunger per 30s', s1.hunger === 18);

  const s2 = new PlayerStats();
  for (let i = 0; i < 10; i++) s2.onJump(true);
  s2.onJump(false);
  check('10 sprint-jumps cost 1 hunger (plain jumps free)', s2.hunger === 19);

  const s3 = new PlayerStats();
  s3.hp = 10; s3.hunger = 20;
  s3.update(4, {});
  check('regen heals 1 hp per 4s and costs 1 hunger', s3.hp === 11 && s3.hunger === 19);

  const s4 = new PlayerStats();
  s4.hunger = 0; s4.hp = 3;
  for (let i = 0; i < 12; i++) s4.update(1, {});
  check('starving floors at hp 1 (never death)', s4.hp === 1 && !s4.dead);

  const s5 = new PlayerStats();
  for (let i = 0; i < 14; i++) s5.update(1, { headInWater: true });
  check('breath ticks down while submerged', s5.breath === 1 && s5.hp === 20);
  s5.update(1, { headInWater: true }); // breath 0, first drown tick
  s5.update(1, { headInWater: true }); // second drown tick
  check('drowning deals 2 hp/s once breath is empty', s5.breath === 0 && s5.hp === 16);
  for (let i = 0; i < 4; i++) s5.update(1, {});
  check('breath refills at 4x out of water', s5.breath === MAX_BREATH);

  const s6 = new PlayerStats();
  s6.update(1, {});                      // time = 1
  s6.damage(5, 'fall');                  // hp 15, lastDamageTime = 1
  s6.breath = 0; s6._drownTimer = 0.95;
  s6.update(0.1, { headInWater: true }); // drown tick at t=1.1, inside the 0.5s window
  check('invulnerability window blocks a drown tick', s6.hp === 15);
  s6.update(1, { headInWater: true });   // t=2.1: outside the window
  check('drowning resumes after the window', s6.hp === 13);

  const s7 = new PlayerStats();
  s7.damage(25, 'fall');
  check('hp 0 -> dead with cause', s7.dead && s7.hp === 0 && s7.causeOfDeath === 'fall');
  s7.respawn();
  check('respawn restores everything', !s7.dead && s7.hp === 20 && s7.hunger === 20 && s7.breath === MAX_BREATH);
}

// --- 23. fall damage + swimming -----------------------------------------------------------
suite('23. fall damage + swimming');
{
  const fallFrom = (y, world) => {
    const stats = new PlayerStats();
    const p = new PlayerPhysics(world, { x: 0.5, y, z: 0.5 });
    p.onLand = (d) => { if (d > 3) stats.damage(Math.floor(d - 3), 'fall'); };
    for (let i = 0; i < 400; i++) p.update(1 / 60, {});
    return { stats, p };
  };

  const f4 = fallFrom(14, new MapWorld({ solidBelow: 10 }));
  check('fall of 4 deals 1 hp', f4.stats.hp === 19 && f4.p.onGround);

  const f10 = fallFrom(20, new MapWorld({ solidBelow: 10 }));
  check('fall of 10 deals 7 hp', f10.stats.hp === 13);

  const fSafe = fallFrom(10.5, new MapWorld({ solidBelow: 10 }));
  check('short falls are harmless', fSafe.stats.hp === 20);

  // 3-deep pool over a stone floor.
  const pool = new MapWorld({ solidBelow: 10 });
  for (let y = 10; y <= 12; y++) {
    for (let x = 0; x <= 2; x++) {
      for (let z = 0; z <= 2; z++) pool.setBlock(x, y, z, BLOCK.WATER);
    }
  }
  const fWater = fallFrom(18, pool);
  check('landing in water deals no fall damage', fWater.stats.hp === 20 && fWater.p.feetInWater);

  const p2 = new PlayerPhysics(pool, { x: 1.5, y: 12.5, z: 1.5 });
  let minVy = 0;
  for (let i = 0; i < 300; i++) { p2.update(1 / 60, {}); minVy = Math.min(minVy, p2.vel.y); }
  check('swimming: sink speed is capped at -2', minVy >= -2 - 1e-9 && p2.feetInWater);
  check('swimming: settles standing on the pool floor', p2.onGround && Math.abs(p2.pos.y - 10) < 1e-9);

  for (let i = 0; i < 60; i++) p2.update(1 / 60, { jump: true });
  check('swimming: Space swims up', p2.pos.y > 10.5);

  const p3 = new PlayerPhysics(pool, { x: 1.5, y: 12.5, z: 1.5 });
  p3.update(1 / 60, { x: 1, sprint: true });
  check('swimming: horizontal speed is 2.2 (no sprint)',
    Math.abs(Math.hypot(p3.vel.x, p3.vel.z) - 2.2) < 1e-9);
}

// --- 24. falling blocks ---------------------------------------------------------------------
suite('24. falling blocks (sand/gravel gravity)');
{
  const rig = () => {
    const w = new MapWorld({ solidBelow: 10 });
    const drops = { spawned: [], spawn(id, x, y, z) { this.spawned.push(id); } };
    const fb = new FallingBlocks(w, drops);
    w.onBlockChanged = (x, y, z, p, n) => fb.onBlockChanged(x, y, z, p, n);
    return { w, drops, fb };
  };
  const run = (fb, seconds) => { for (let i = 0; i < seconds * 60; i++) fb.update(1 / 60); };

  {
    const { w, fb } = rig();
    w.setBlock(3, 11, 3, BLOCK.STONE); // support
    w.setBlock(3, 12, 3, BLOCK.SAND);
    w.setBlock(3, 11, 3, BLOCK.AIR);   // break the support
    check('sand over air becomes a falling entity', fb.list.length === 1 && w.getBlock(3, 12, 3) === BLOCK.AIR);
    run(fb, 3);
    check('falling sand lands as a block on the stone below',
      fb.list.length === 0 && w.getBlock(3, 10, 3) === BLOCK.SAND);
  }
  {
    const { w, drops, fb } = rig();
    w.setBlock(5, 10, 5, BLOCK.TORCH);
    w.setBlock(5, 11, 5, BLOCK.STONE);
    w.setBlock(5, 12, 5, BLOCK.SAND);
    w.setBlock(5, 11, 5, BLOCK.AIR);
    run(fb, 3);
    check('sand landing on a torch breaks into a drop',
      drops.spawned.length === 1 && drops.spawned[0] === BLOCK.SAND &&
      w.getBlock(5, 10, 5) === BLOCK.TORCH && w.getBlock(5, 11, 5) === BLOCK.AIR);
  }
  {
    const { w, fb } = rig();
    w.setBlock(7, 11, 7, BLOCK.STONE);
    w.setBlock(7, 12, 7, BLOCK.SAND);
    w.setBlock(7, 13, 7, BLOCK.SAND);
    w.setBlock(7, 11, 7, BLOCK.AIR);
    run(fb, 3);
    check('two-stack collapses fully and restacks',
      w.getBlock(7, 10, 7) === BLOCK.SAND && w.getBlock(7, 11, 7) === BLOCK.SAND && fb.list.length === 0);
  }
  {
    const { w, fb } = rig();
    w.setBlock(9, 12, 9, BLOCK.SAND); // placed with air below
    check('placed sand with air below falls immediately',
      fb.list.length === 1 && w.getBlock(9, 12, 9) === BLOCK.AIR);
    run(fb, 3);
    check('...and lands as a block', w.getBlock(9, 10, 9) === BLOCK.SAND);
  }
  {
    const { w, fb } = rig();
    w.setBlock(11, 11, 11, BLOCK.STONE);
    w.setBlock(11, 12, 11, BLOCK.GRAVEL);
    w.setBlock(11, 11, 11, BLOCK.AIR);
    check('gravel falls too (falls flag)', fb.list.length === 1);
  }
}

// --- 25. flowing water ---------------------------------------------------------------------
suite('25. flowing water');
{
  const rig = (opts) => {
    const w = new MapWorld(opts);
    const wf = new WaterFlow(w);
    w.onBlockChanged = (x, y, z, p, n) => wf.onBlockChanged(x, y, z, p, n);
    return { w, wf };
  };
  const run = (wf, seconds) => { for (let i = 0; i < seconds * 20; i++) wf.update(0.05); };

  {
    const { w, wf } = rig({ solidBelow: 10 });
    w.setBlock(1, 10, 0, BLOCK.WATER); // source on a stone floor
    run(wf, 10);
    const levels = [];
    for (let x = 2; x <= 8; x++) levels.push(waterLevel(w.getBlock(x, 10, 0)));
    check('source spreads level 1..7 in a line and stops',
      levels.join(',') === '1,2,3,4,5,6,7' && w.getBlock(9, 10, 0) === BLOCK.AIR);
    check('the source itself is unchanged', w.getBlock(1, 10, 0) === BLOCK.WATER);
  }
  {
    const { w, wf } = rig({ solidBelow: 9 });
    w.setBlock(1, 15, 0, BLOCK.WATER); // source above an air shaft
    run(wf, 10);
    check('water falls down a hole keeping level 1, then pools and spreads',
      w.getBlock(1, 14, 0) === BLOCK.WATER1 && w.getBlock(1, 10, 0) === BLOCK.WATER1 &&
      w.getBlock(1, 9, 0) === BLOCK.WATER1 && w.getBlock(2, 9, 0) === BLOCK.WATER2);
  }
  {
    const { w, wf } = rig({ solidBelow: 10 });
    w.setBlock(1, 10, 0, BLOCK.WATER);
    run(wf, 10);
    w.setBlock(1, 10, 0, BLOCK.AIR); // remove the source
    run(wf, 20);
    let anyWater = false;
    for (const id of w.map.values()) if (isWater(id)) anyWater = true;
    check('removing the source decays the whole trail to air', !anyWater);
  }
  {
    const { wf } = rig({});
    for (let i = 0; i < 5000; i++) wf.schedule(i, 5, 0);
    check('queue is capped at 4096', wf.queue.length === 4096);

    const wf2 = new WaterFlow(new MapWorld());
    for (let i = 0; i < 300; i++) wf2.schedule(i, 5, 0);
    wf2.update(0.05);
    check('budget processes at most 128 cells per call', wf2.queue.length === 300 - 128);
  }
  {
    const { w, wf } = rig({ solidBelow: 9 });
    // Walled 5x5 pool of sources: no air neighbors, nothing to do.
    for (let x = -1; x <= 5; x++) {
      for (let z = -1; z <= 5; z++) {
        if (x === -1 || x === 5 || z === -1 || z === 5) w.setBlock(x, 9, z, BLOCK.STONE);
      }
    }
    for (let x = 0; x <= 4; x++) {
      for (let z = 0; z <= 4; z++) w.setBlock(x, 9, z, BLOCK.WATER);
    }
    run(wf, 5);
    let sources = 0, flowing = 0;
    for (const id of w.map.values()) {
      if (id === BLOCK.WATER) sources++;
      else if (isWater(id)) flowing++;
    }
    check('an ocean of sources stays put', sources === 25 && flowing === 0 && wf.queue.length === 0);
  }
}

// --- 26. mesher water levels ----------------------------------------------------------------
suite('26. mesher water levels');
{
  const c = new Chunk(0, 0);
  c.set(5, 10, 5, BLOCK.WATER);
  c.set(7, 10, 5, BLOCK.WATER1);
  const m = meshChunk(c, stubWorld, stubUV);
  const H1 = (7 - 1) / 7 * 13 / 16 + 1 / 16; // water1 visual height = 85/112
  let srcTop = -1, flowTop = -1, flowSideTop = -1;
  for (let i = 0; i < m.water.positions.length; i += 3) {
    const x = m.water.positions[i], y = m.water.positions[i + 1], z = m.water.positions[i + 2];
    if (z < 5 || z > 6) continue;
    if (m.water.normals[i + 1] === 1) { // top faces
      if (x >= 5 && x <= 6) srcTop = Math.max(srcTop, y);
      if (x >= 7 && x <= 8) flowTop = Math.max(flowTop, y);
    } else if (m.water.normals[i + 1] === 0 && x >= 7 && x <= 8) { // water1 sides
      flowSideTop = Math.max(flowSideTop, y);
    }
  }
  check('source water top face stays at 14/16', Math.abs(srcTop - (10 + 14 / 16)) < 1e-9);
  check('flowing water1 top face is lower than the source',
    flowTop > 10 && flowTop < srcTop && Math.abs(flowTop - (10 + H1)) < 1e-9);
  check('flowing water1 side faces stop at their own level top',
    Math.abs(flowSideTop - (10 + H1)) < 1e-9);
}

// --- 27. inventory (36 slots, cap 64) ------------------------------------------------
suite('27. inventory (36 slots, cap 64)');
{
  check('STACK_CAP is 64', STACK_CAP === 64);
  const inv0 = new Inventory();
  check('36 slots, hotbar is 0..8', SLOT_COUNT === 36 && HOTBAR_SIZE === 9 && inv0.slots.length === 36);

  const inv = new Inventory();
  inv.select(8); inv.removeSelected(34); // dirt -> 30
  const left = inv.addBlock(BLOCK.DIRT, 40);
  check('addBlock stacks up to 64, overflow into empty slot',
    inv.slots[8].count === 64 && left === 0 && inv.slots[9].count === 6);

  const inv2 = new Inventory();
  inv2.select(8); inv2.removeSelected(64); // hotbar slot 8 empty, main empty
  inv2.addBlock(BLOCK.SAND, 3);
  check('pick-ups fill hotbar empties before main empties',
    inv2.slots[8] && inv2.slots[8].id === BLOCK.SAND && inv2.slots[9] === null);

  const inv3 = new Inventory();
  inv3.slots[0].dur = 42;
  inv3.slots[20] = { kind: 'block', id: BLOCK.STONE, count: 5 };
  inv3.swap(0, 20);
  check('swap preserves tool durability',
    inv3.slots[20].id === 'wooden_pickaxe' && inv3.slots[20].dur === 42 && inv3.slots[0].id === BLOCK.STONE);

  const inv4 = new Inventory();
  inv4.slots[10] = { kind: 'block', id: BLOCK.DIRT, count: 7 };
  inv4.splitTo(10, 20);
  check('splitTo moves half (ceil) into an empty slot', inv4.slots[10].count === 3 && inv4.slots[20].count === 4);
  inv4.placeOne(10, 20);
  check('placeOne moves a single unit', inv4.slots[10].count === 2 && inv4.slots[20].count === 5);

  const inv5 = new Inventory();
  inv5.quickMove(8); // dirt 64 -> first main slot
  check('quickMove hotbar -> main', inv5.slots[8] === null && inv5.slots[9].id === BLOCK.DIRT && inv5.slots[9].count === 64);
  inv5.quickMove(9); // and back -> first hotbar empty
  check('quickMove main -> hotbar', inv5.slots[8] && inv5.slots[8].id === BLOCK.DIRT && inv5.slots[9] === null);
}

// --- 28. crafting ---------------------------------------------------------------------
suite('28. crafting');
{
  const log = () => ({ kind: 'block', id: BLOCK.OAK_LOG, count: 1 });
  const planks = (n = 1) => ({ kind: 'block', id: BLOCK.OAK_PLANKS, count: n });
  const stick = (n = 1) => ({ kind: 'item', id: 'stick', count: n });
  const coal = (n = 1) => ({ kind: 'item', id: 'coal', count: n });
  const cobble = () => ({ kind: 'block', id: BLOCK.COBBLESTONE, count: 1 });
  const gem = () => ({ kind: 'item', id: 'diamond', count: 1 });

  check('shapeless: 1 log -> 4 planks anywhere in 2x2',
    matchRecipe([null, null, null, log()], 2).output.key === 'block:17' &&
    matchRecipe([log(), null, null, null], 2).output.n === 4);
  check('shaped: 2 planks vertical -> 4 sticks',
    (() => { const m = matchRecipe([planks(), null, planks(), null], 2); return m.output.key === 'item:stick' && m.output.n === 4; })());
  check('torch: coal above stick -> 4 torches; stick above coal -> null',
    matchRecipe([coal(), null, stick(), null], 2).output.key === 'block:19' &&
    matchRecipe([stick(), null, coal(), null], 2) === null);
  check('patterns match anywhere in a 3x3 (trim normalization)',
    matchRecipe([null, null, null, null, coal(), null, null, stick(), null], 3).output.key === 'block:19');
  check('3-wide recipes need a 3x3 grid', matchRecipe([cobble(), cobble(), cobble(), cobble()], 2) === null);
  check('furnace: 8 cobblestone ring -> furnace block',
    matchRecipe([cobble(), cobble(), cobble(), cobble(), null, cobble(), cobble(), cobble(), cobble()], 3).output.key === 'block:28');
  check('wooden pickaxe recipe (planks over 2 sticks)',
    matchRecipe([planks(), planks(), planks(), null, stick(), null, null, stick(), null], 3).output.key === 'item:wooden_pickaxe');
  check('diamond pickaxe recipe (gems over 2 sticks)',
    matchRecipe([gem(), gem(), gem(), null, stick(), null, null, stick(), null], 3).output.key === 'item:diamond_pickaxe');
  check('wrong pattern -> null (pickaxe missing the second stick)',
    matchRecipe([planks(), planks(), planks(), null, stick(), null, null, null, null], 3) === null);

  const g2 = [planks(), null, planks(), null];
  const out = craftOnce(g2, 2);
  check('craftOnce consumes 1 per ingredient and returns the output slot',
    out.id === 'stick' && out.count === 4 && g2.every((s) => s === null));
  const out2 = craftOnce([gem(), gem(), gem(), null, stick(), null, null, stick(), null], 3);
  check('crafted tools come with full durability', out2.dur === 1562);

  const inv = new Inventory();
  inv.slots.fill(null);
  const g3 = [planks(3), null, planks(3), null];
  const crafts = craftAll(g3, 2, inv);
  check('craftAll loops until ingredients run out',
    crafts === 3 && inv.slots[0].id === 'stick' && inv.slots[0].count === 12 && g3.every((s) => s === null));
  check('recipe count is 21 (5 utility + 16 tools)', RECIPE_COUNT === 21);
}

// --- 29. furnace ------------------------------------------------------------------------
suite('29. furnace');
{
  const rig = () => {
    const w = new MapWorld();
    const drops = { spawned: [], spawn(s, x, y, z) { this.spawned.push(s); } };
    const fm = new FurnaceManager(w, drops);
    w.onBlockChanged = (x, y, z, p, n) => fm.onBlockChanged(x, y, z, p, n);
    return { w, drops, fm };
  };
  const iron = (n) => ({ kind: 'block', id: BLOCK.IRON_ORE, count: n });
  const coalFuel = (n) => ({ kind: 'item', id: 'coal', count: n });

  {
    const { w, fm } = rig();
    w.setBlock(1, 1, 1, BLOCK.FURNACE);
    const f = fm.get(1, 1, 1);
    f.input = iron(2);
    f.fuel = coalFuel(1);
    fm.update(0.1); // consumes the coal and starts burning
    const consumed = f.fuel === null && f.burnLeft > 79 && f.burnLeft <= 80;
    for (let i = 0; i < 99; i++) fm.update(0.1); // 10s total
    check('fuel is consumed and 1 item cooks in 10s',
      consumed && f.output && f.output.id === 'iron_ingot' && f.output.count === 1 && f.input.count === 1);
  }
  {
    const { w, fm } = rig();
    w.setBlock(1, 1, 1, BLOCK.FURNACE);
    const f = fm.get(1, 1, 1);
    f.input = { kind: 'block', id: BLOCK.DIAMOND_ORE, count: 1 }; // not smeltable
    f.fuel = coalFuel(1);
    for (let i = 0; i < 200; i++) fm.update(0.1);
    check('wrong input neither cooks nor consumes fuel',
      f.output === null && f.fuel.count === 1 && f.burnLeft === 0);
  }
  {
    const { w, fm } = rig();
    w.setBlock(1, 1, 1, BLOCK.FURNACE);
    const f = fm.get(1, 1, 1);
    f.input = iron(3);
    f.output = { kind: 'item', id: 'iron_ingot', count: 64 };
    f.fuel = coalFuel(1);
    for (let i = 0; i < 200; i++) fm.update(0.1);
    check('full output blocks cooking (cap 64)', f.input.count === 3 && f.fuel.count === 1 && f.output.count === 64);
  }
  {
    const { w, fm } = rig();
    w.setBlock(1, 1, 1, BLOCK.FURNACE);
    const f = fm.get(1, 1, 1);
    f.input = { kind: 'block', id: BLOCK.OAK_LOG, count: 1 };
    f.fuel = coalFuel(1);
    for (let i = 0; i < 101; i++) fm.update(0.1);
    check('oak_log smelts into coal (charcoal)', f.output && f.output.id === 'coal');
  }
  {
    const { w, drops, fm } = rig();
    w.setBlock(1, 1, 1, BLOCK.FURNACE);
    const f = fm.get(1, 1, 1);
    f.input = iron(2); f.fuel = coalFuel(1); f.output = { kind: 'item', id: 'iron_ingot', count: 1 };
    w.setBlock(1, 1, 1, BLOCK.AIR); // break -> spill
    check('breaking a furnace spills its contents as drops',
      fm.get(1, 1, 1) === null && drops.spawned.length === 3);
  }
  {
    const { w, fm } = rig();
    w.setBlock(1, 1, 1, BLOCK.FURNACE);
    const f = fm.get(1, 1, 1);
    f.input = iron(2); f.fuel = coalFuel(1);
    for (let i = 0; i < 201; i++) fm.update(0.1); // 2 items cooked
    const taken = fm.takeOutput(1, 1, 1, 64);
    check('XP accumulates per smelt and pays on collect',
      taken.slot.count === 2 && Math.abs(taken.xp - 1.4) < 1e-9 && f.xp === 0);
  }
  {
    check('fuel table: coal 80, log/planks 15, stick 5, any tool 10',
      fuelSeconds({ kind: 'item', id: 'coal' }) === 80 &&
      fuelSeconds({ kind: 'block', id: BLOCK.OAK_LOG }) === 15 &&
      fuelSeconds({ kind: 'block', id: BLOCK.OAK_PLANKS }) === 15 &&
      fuelSeconds({ kind: 'item', id: 'stick' }) === 5 &&
      fuelSeconds({ kind: 'item', id: 'wooden_pickaxe', dur: 30 }) === 10);
  }
}

// --- 30. xp -------------------------------------------------------------------------------
suite('30. xp');
{
  const x = new PlayerXP();
  x.add(7);
  check('level curve: 7 points -> level 1', x.level === 1 && x.points === 0);
  x.add(9); // 1 -> 2 costs 7 + 2*1 = 9
  check('level curve: cost grows (7+2*l)', x.level === 2 && x.points === 0);
  x.add(2.5);
  check('fractional points accumulate', x.level === 2 && Math.abs(x.points - 2.5) < 1e-9);
  check('ore break XP values (registry)',
    BLOCKS[BLOCK.COAL_ORE].xp === 2 && BLOCKS[BLOCK.DIAMOND_ORE].xp === 4 && BLOCKS[BLOCK.GOLD_ORE].xp === 3);
  x.reset();
  check('reset (death) clears XP', x.level === 0 && x.points === 0);
}

// --- 31. worldgen ore veins -----------------------------------------------------------------
suite('31. worldgen ore veins');
{
  const found = { [BLOCK.COAL_ORE]: false, [BLOCK.IRON_ORE]: false, [BLOCK.DIAMOND_ORE]: false };
  outer:
  for (let cz = -4; cz <= 4; cz++) {
    for (let cx = -4; cx <= 4; cx++) {
      const chunk = generateChunk(new Chunk(cx, cz));
      for (let i = 0; i < chunk.data.length; i++) {
        const id = chunk.data[i];
        if (id in found) found[id] = true;
      }
      if (Object.values(found).every(Boolean)) break outer;
    }
  }
  check('coal_ore appears within chunk radius 4', found[BLOCK.COAL_ORE]);
  check('iron_ore appears within chunk radius 4', found[BLOCK.IRON_ORE]);
  check('diamond_ore appears within chunk radius 4', found[BLOCK.DIAMOND_ORE]);
}

// --- 32. M5 registry additions ----------------------------------------------------------------
suite('32. M5 registry additions');
{
  check('new items exist with tiles',
    ['stick', 'coal', 'iron_ingot', 'gold_ingot', 'diamond'].every((id) => getItem(id) && getItem(id).tile));
  check('crafting_table: solid, axe, drops itself',
    BLOCKS[BLOCK.CRAFTING_TABLE].solid && BLOCKS[BLOCK.CRAFTING_TABLE].tool === 'axe' &&
    BLOCKS[BLOCK.CRAFTING_TABLE].drops === BLOCK.CRAFTING_TABLE);
  check('furnace: solid, pickaxe, drops itself',
    BLOCKS[BLOCK.FURNACE].solid && BLOCKS[BLOCK.FURNACE].tool === 'pickaxe' &&
    BLOCKS[BLOCK.FURNACE].drops === BLOCK.FURNACE);
  const woodPick = { kind: 'item', id: 'wooden_pickaxe', count: 1, dur: 60 };
  const stonePick = { kind: 'item', id: 'stone_pickaxe', count: 1, dur: 132 };
  const ironPick = { kind: 'item', id: 'iron_pickaxe', count: 1, dur: 251 };
  check('coal_ore drops the coal item (tier 1 gate kept)',
    dropFor(BLOCK.COAL_ORE, woodPick) === 'item:coal' && dropFor(BLOCK.COAL_ORE, null) === null);
  check('diamond_ore drops the diamond gem (tier 3 gate kept)',
    dropFor(BLOCK.DIAMOND_ORE, ironPick) === 'item:diamond' && dropFor(BLOCK.DIAMOND_ORE, stonePick) === null);
  check('every dropItem is a registered item',
    BLOCKS.every((b) => !b.dropItem || getItem(b.dropItem) !== null));
}

// --- 33. mob ai ---------------------------------------------------------------------
suite('33. mob ai');
{
  const aiCtx = (world, playerPos, over = {}) => ({
    world, playerPos, playerAlive: true, isNight: true,
    rng: mulberry32(7),
    dmg: [],
    damagePlayer(...a) { this.dmg.push(a); },
    shootArrow() {},
    ...over,
  });

  { // chase with clear LOS
    const w = new MapWorld({ solidBelow: 10 });
    const m = new Mob('shambler', 15.5, 10, 0.5);
    tickAI(m, aiCtx(w, { x: 0.5, y: 10, z: 0.5 }));
    check('hostile chases in range with LOS', m.state === 'chase' && m.moveTarget !== null);
  }
  { // no chase without LOS
    const w = new MapWorld({ solidBelow: 10 });
    for (let y = 10; y <= 13; y++) w.setBlock(8, y, 0, BLOCK.STONE);
    const m = new Mob('shambler', 15.5, 10, 0.5);
    tickAI(m, aiCtx(w, { x: 0.5, y: 10, z: 0.5 }));
    check('no chase without line of sight', m.state !== 'chase');
  }
  { // melee attack + cooldown
    const w = new MapWorld({ solidBelow: 10 });
    const m = new Mob('shambler', 1.8, 10, 0.5);
    const ctx = aiCtx(w, { x: 0.5, y: 10, z: 0.5 });
    tickAI(m, ctx);
    tickAI(m, ctx); // immediately again: still on cooldown
    check('melee hits for mob damage, then cools down',
      ctx.dmg.length === 1 && ctx.dmg[0][0] === 3 && ctx.dmg[0][1] === 'shambler' && m.attackCd > 0);
  }
  { // crawler day-neutrality
    const w = new MapWorld({ solidBelow: 10 });
    const m = new Mob('crawler', 5.5, 10, 0.5);
    const day = aiCtx(w, { x: 0.5, y: 10, z: 0.5 }, { isNight: false });
    tickAI(m, day);
    const neutral = m.state !== 'chase';
    m.provoked = true;
    tickAI(m, day);
    check('crawler is day-neutral until provoked', neutral && m.state === 'chase');
  }
  { // animal flees when hit
    const w = new MapWorld({ solidBelow: 10 });
    const mgr = new MobManager(w, mulberry32(3));
    const pig = mgr.spawn('pig', 5.5, 10, 0.5);
    mgr.damageMob(pig, 1, null, { x: 0.5, y: 10, z: 0.5 });
    tickAI(pig, aiCtx(w, { x: 0.5, y: 10, z: 0.5 }));
    check('animal flees from the damage source',
      pig.state === 'flee' && pig.moveTarget !== null && pig.moveTarget.x > pig.pos.x);
  }
  { // mob lands and auto-jumps a 1-block wall
    const w = new MapWorld({ solidBelow: 10 });
    const mgr = new MobManager(w, mulberry32(5));
    const m = mgr.spawn('shambler', 0.5, 12, 0.5);
    // playerAlive false: AI won't chase. Player must stay NEAR or the mob despawns.
    const ctx = { playerPos: { x: 0.5, y: 10, z: 0.5 }, playerAlive: false, isNight: false, skyFactor: 0 };
    for (let i = 0; i < 120; i++) mgr.update(1 / 60, ctx);
    const landed = m.onGround && Math.abs(m.pos.y - 10) < 1e-9;
    check('mob lands on the ground', landed);

    w.setBlock(2, 10, 0, BLOCK.STONE); // 1-block wall in its path
    m.pos.x = 0.5; m.pos.z = 0.5; m.vel = { x: 0, y: 0, z: 0 }; // deterministic start
    let peak = 0;
    for (let i = 0; i < 240; i++) {
      m.moveTarget = { x: 6, z: 0.5, speed: 2 }; // re-assert: AI wander re-decides at 10Hz
      mgr.update(1 / 60, ctx);
      peak = Math.max(peak, m.pos.y);
    }
    check('mob auto-jumps when horizontally blocked', peak > 10.9);
  }
}

// --- 34. spawner -----------------------------------------------------------------------
suite('34. spawner');
{
  {
    const w = new MapWorld({ solidBelow: 10, skyLight: 15 });
    const sp = new Spawner(w, mulberry32(11));
    check('no hostile spawn at combined light >= 8', !sp.canSpawnHostileAt(0, 10, 0, 1));
    w.skyLight = 0;
    check('hostile spawn allowed in darkness', sp.canSpawnHostileAt(0, 10, 0, 1));
  }
  {
    const w = new MapWorld({ solidBelow: 10, skyLight: 0 });
    const sp = new Spawner(w, mulberry32(13));
    const p = { x: 0.5, y: 10, z: 0.5 };
    let inRing = true, any = false;
    for (let i = 0; i < 50; i++) {
      const s = sp.trySpawnHostile({ playerPos: p, skyFactor: 1 }, 0);
      if (!s) continue;
      any = true;
      const d = dist2D(s, p);
      if (d < 23 || d > 49) inRing = false;
    }
    check('hostile spawns stay in the 24-48 ring', any && inRing);
    check('hostile cap of 10 blocks spawning', sp.trySpawnHostile({ playerPos: p, skyFactor: 1 }, 10) === null);
  }
  {
    const w = new MapWorld({ solidBelow: 10, skyLight: 0 });
    const mgr = new MobManager(w, mulberry32(17));
    const far = mgr.spawn('shambler', 100.5, 10, 0.5);
    mgr.update(1 / 60, { playerPos: { x: 0.5, y: 10, z: 0.5 }, playerAlive: true, isNight: true, skyFactor: 0 });
    check('hostiles despawn beyond 64', !mgr.list.includes(far));
  }
  {
    const w = new MapWorld({ solidBelow: 10, skyLight: 15 });
    const mgr = new MobManager(w, mulberry32(19));
    const m = mgr.spawn('shambler', 5.5, 10, 0.5);
    const ctx = { playerPos: { x: 0.5, y: 10, z: 0.5 }, playerAlive: true, isNight: false, skyFactor: 1 };
    mgr.update(1.05, ctx);
    check('shambler burns in daylight at sky 15', m.hp < m.def.hp);
  }
  {
    // passive spawn: deterministic per chunk hash; grass world stub
    const grassWorld = { getBlock: (x, y, z) => (y === 40 ? BLOCK.GRASS : BLOCK.AIR) };
    const sp = new Spawner(grassWorld, mulberry32(23));
    let hit = null, miss = null;
    for (let cx = 0; cx < 200 && (!hit || !miss); cx++) {
      const c = { cx, cz: 0 };
      const out = sp.passiveSpawnForChunk(c);
      if (out.length > 0 && !hit) hit = c;
      if (out.length === 0 && !miss) miss = c;
    }
    check('passive spawn is deterministic per chunk',
      hit !== null && JSON.stringify(sp.passiveSpawnForChunk(hit)) === JSON.stringify(sp.passiveSpawnForChunk(hit)));
    check('most chunks spawn no passives', miss !== null);
    check('passive spawns stand on grass at y=41',
      hit !== null && sp.passiveSpawnForChunk(hit).every((s) => s.y === 41));
  }
}

// --- 35. combat ---------------------------------------------------------------------------
suite('35. combat');
{
  check('sword damage table 4/5/6/7, everything else 1',
    attackDamage(null) === 1 &&
    attackDamage({ kind: 'item', id: 'wooden_sword' }) === 4 &&
    attackDamage({ kind: 'item', id: 'stone_sword' }) === 5 &&
    attackDamage({ kind: 'item', id: 'iron_sword' }) === 6 &&
    attackDamage({ kind: 'item', id: 'diamond_sword' }) === 7 &&
    attackDamage({ kind: 'item', id: 'wooden_axe' }) === 1);
  {
    const w = new MapWorld({ solidBelow: 10 });
    const mgr = new MobManager(w, mulberry32(29));
    const near = mgr.spawn('shambler', 2.5, 10, 0.5);
    mgr.spawn('pig', 4.5, 10, 0.5);
    const picked = pickMobTarget(mgr.list, { x: 0.5, y: 11.5, z: 0.5 }, { x: 1, y: 0, z: 0 });
    check('hit test picks the closest mob along the look dir', picked === near);
    check('nothing picked beyond 3.5 reach',
      pickMobTarget(mgr.list, { x: 0.5, y: 11.5, z: 0.5 }, { x: -1, y: 0, z: 0 }) === null);
  }
  {
    const w = new MapWorld({ solidBelow: 10 });
    const mgr = new MobManager(w, mulberry32(31));
    const m = mgr.spawn('shambler', 2.5, 10, 0.5);
    mgr.damageMob(m, 1, { x: 1, y: 0, z: 0 });
    check('knockback launches the mob', m.vel.x === 6 && m.vel.y === 3);
  }
  {
    const w = new MapWorld({ solidBelow: 10 });
    const drops = { spawned: [], spawn(s) { this.spawned.push(s); } };
    const xp = new PlayerXP();
    const mgr = new MobManager(w, mulberry32(37));
    mgr.drops = drops; mgr.xp = xp;
    const m = mgr.spawn('shambler', 2.5, 10, 0.5);
    mgr.damageMob(m, 21, { x: 1, y: 0, z: 0 }); // dead in one blow
    check('mob death spawns its drops and pays XP',
      m.dead && drops.spawned.length === 1 && drops.spawned[0].id === 'rotten_flesh' && xp.points === 5);
  }
  check('swords get no block-break speed bonus',
    breakTimeFor(BLOCK.STONE, { kind: 'item', id: 'diamond_sword', count: 1, dur: 1562 }) === 4);
}

// --- 36. explosion ---------------------------------------------------------------------------
suite('36. explosion');
{
  const rig = (id = BLOCK.DIRT) => {
    const a = flatChunk(0, 0, 40, id), b = flatChunk(1, 0, 40, id);
    const w = worldWith(a, b);
    const drops = { spawned: [], spawn(s) { this.spawned.push(s); } };
    let relights = 0;
    const orig = w._relightEdit.bind(w);
    w._relightEdit = (c) => { relights++; orig(c); };
    return { w, drops, count: () => relights };
  };
  {
    const { w } = rig(BLOCK.STONE);
    w.setBlock(16, 35, 8, BLOCK.BEDROCK);
    const out = explode(w, 16.5, 35.5, 8.5, null, mulberry32(41));
    check('explosion destroys blocks in radius, bedrock survives',
      out.destroyed > 10 && w.getBlock(16, 35, 8) === BLOCK.BEDROCK && w.getBlock(16, 36, 8) === BLOCK.AIR);
  }
  check('damage falls off with distance (12 -> 6 -> 0)',
    explosionDamage({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }) === 12 &&
    explosionDamage({ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }) === 6 &&
    explosionDamage({ x: 0, y: 0, z: 0 }, { x: 4, y: 0, z: 0 }) === 0);
  {
    const { w, drops, count } = rig(BLOCK.DIRT);
    const out = explode(w, 16.5, 35.5, 8.5, drops, mulberry32(43));
    check('drops stay within 0..destroyed and roughly under 80%',
      out.destroyed > 0 && out.spawned >= 0 && out.spawned <= out.destroyed &&
      out.spawned / out.destroyed <= 0.8);
    check('one relight batch per affected chunk (2 chunks)', count() === 2);
  }
}

// --- 37. projectiles ---------------------------------------------------------------------------
suite('37. projectiles');
{
  {
    const w = new MapWorld();
    const p = new Projectiles(w);
    p.spawn(0, 20, 0, { x: 10, y: 0, z: 0 });
    for (let i = 0; i < 30; i++) p.update(1 / 60, { x: 100, y: 0, z: 100 }, null);
    check('gravity curves the arrow down', p.list.length === 1 && p.list[0].vel.y < 0 && p.list[0].pos.y < 20);
  }
  {
    const w = new MapWorld();
    const p = new Projectiles(w);
    const hits = [];
    p.spawn(0.5, 11, 0.5, { x: 0, y: 0, z: 0 });
    p.update(1 / 60, { x: 0.5, y: 10, z: 0.5 }, (n) => hits.push(n));
    check('arrow hitting the player damages and despawns', hits.length === 1 && hits[0] === 3 && p.list.length === 0);
  }
  {
    const w = new MapWorld({ solidBelow: 10 });
    const p = new Projectiles(w);
    p.spawn(0.5, 12, 0.5, { x: 0, y: -5, z: 0 });
    for (let i = 0; i < 60; i++) p.update(1 / 60, { x: 100, y: 0, z: 100 }, null);
    check('arrow despawns on a solid block', p.list.length === 0);
  }
}

// --- 38. M6 items + food ----------------------------------------------------------------------
suite('38. M6 items + food');
{
  check('new foods have food values',
    getItem('raw_porkchop').food === 2 && getItem('cooked_porkchop').food === 6 &&
    getItem('raw_beef').food === 2 && getItem('cooked_beef').food === 6 &&
    getItem('raw_chicken').food === 1 && getItem('cooked_chicken').food === 5 &&
    getItem('rotten_flesh').food === 2);
  check('mob materials exist with tiles',
    ['bone', 'string', 'blast_powder', 'wool', 'feather'].every((id) => getItem(id) && getItem(id).tile));
  check('furnace smelts raw meat into cooked meat',
    SMELT['item:raw_porkchop'].out === 'item:cooked_porkchop' &&
    SMELT['item:raw_beef'].out === 'item:cooked_beef' &&
    SMELT['item:raw_chicken'].out === 'item:cooked_chicken');
  {
    // poison: rigged rng forces and avoids the roll
    const mkRig = (rng) => {
      const w = new MapWorld({ solidBelow: 10 });
      const hotbar = new Hotbar();
      hotbar.select(8); hotbar.removeSelected(64);
      hotbar.addItem('raw_chicken', 1);
      hotbar.select(8);
      const stats = new PlayerStats();
      stats.hunger = 10;
      const it = new Interaction(w, hotbar, { spawn() {} }, { pos: { x: 0, y: 0, z: 0 } }, stats);
      it.eatRng = rng;
      return { it, stats };
    };
    const r1 = mkRig(() => 0); // always poison
    r1.it.setPlacing(true);
    const poisoned = r1.stats.hp === 18 && r1.stats.hunger === 11;
    const r2 = mkRig(() => 0.99); // never poison
    r2.it.setPlacing(true);
    check('raw chicken can poison (30% roll respected)',
      poisoned && r2.stats.hp === 20 && r2.stats.hunger === 11);
  }
}

// --- 39. caves & ravines ----------------------------------------------------------------
suite('39. caves & ravines');
{
  let pocket = false, underWater = 0, exposedOre = false;
  outer:
  for (let cz = -6; cz <= 6; cz++) {
    for (let cx = -6; cx <= 6; cx++) {
      const c = generateChunk(new Chunk(cx, cz));
      for (let lz = 0; lz < CHUNK_Z; lz++) {
        for (let lx = 0; lx < CHUNK_X; lx++) {
          for (let y = 2; y < 127; y++) {
            const id = c.get(lx, y, lz);
            if (id === BLOCK.WATER && c.get(lx, y - 1, lz) === BLOCK.AIR) underWater++;
            if (id === BLOCK.AIR && y < 30) {
              let enclosed = true;
              for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
                const n = c.get(lx + dx, y + dy, lz + dz);
                if (n !== BLOCK.STONE && (n < 13 || n > 16)) { enclosed = false; break; }
              }
              if (enclosed) pocket = true;
            }
            if (id >= 13 && id <= 16) { // ore cell with an air neighbor = cave-exposed
              for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
                if (c.get(lx + dx, y + dy, lz + dz) === BLOCK.AIR) { exposedOre = true; break; }
              }
            }
          }
        }
      }
      if (pocket && underWater === 0 && exposedOre) break outer;
    }
  }
  check('enclosed cave pocket exists below y=30 within radius 6', pocket);
  check('caves never carve directly below water columns', underWater === 0);
  check('caves expose ore somewhere in range', exposedOre);
}

// --- 40. persistence (pure serialization) -------------------------------------------------
suite('40. persistence');
{
  const a = flatChunk(0, 0, 40);
  const w1 = worldWith(a);
  w1.setBlock(8, 41, 8, BLOCK.TORCH);
  check('setBlock marks the chunk edited', a.edited === true);

  const b = flatChunk(1, 0, 40);
  const w2 = worldWith(b);
  w2.bulkSet([{ x: 20, y: 41, z: 8, id: BLOCK.STONE }]);
  check('bulkSet marks the chunk edited', b.edited === true);

  const stats = new PlayerStats();
  stats.hp = 14; stats.hunger = 12;
  const xp = new PlayerXP();
  xp.add(9);
  const inv = new Inventory();
  const ctx = {
    seed: 1337, worldTime: 123.5,
    player: { pos: { x: 1, y: 2, z: 3 } }, mode: 'walk',
    stats, xp, inventory: inv, furnaces: null,
  };
  const save = collectSave(w1, ctx);
  check('collectSave includes edited chunks + meta fields',
    save.chunks.has('0,0') && save.chunks.size === 1 &&
    save.meta.seed === 1337 && save.meta.worldTime === 123.5 &&
    save.meta.player.pos.y === 2 && save.meta.stats.hp === 14 &&
    save.meta.xp.level === 1 && save.meta.inventory.length === 36);

  // Roundtrip: overlay the saved bytes onto a fresh world as it generates.
  const w3 = new World();
  check('applySave accepts a valid save', applySave(w3, save) === true);
  w3.update({ x: 8, y: 50, z: 8 }); // generates chunk (0,0), overlay applies
  check('saved edits survive the roundtrip (torch at 8,41,8)',
    w3.getBlock(8, 41, 8) === BLOCK.TORCH &&
    w3.chunks.get('0,0').edited === true);

  check('applySave rejects corrupt input',
    applySave(new World(), null) === false &&
    applySave(new World(), { meta: { seed: 'x' }, chunks: new Map() }) === false &&
    applySave(new World(), { meta: { seed: 1, worldTime: 0 }, chunks: 'nope' }) === false);

  check('serializeChunk copies (not a live view)',
    (() => { const s = serializeChunk(a); a.set(0, 41, 0, BLOCK.GLASS); return s[41 * CHUNK_AREA + 0 * CHUNK_X + 0] !== BLOCK.GLASS; })());
}

// --- 41. settings ---------------------------------------------------------------------------
suite('41. settings');
{
  const loadAll = (rd, calls) => {
    const w = new World();
    w.setRenderDistance(rd);
    for (let i = 0; i < calls; i++) w.update({ x: 8, y: 50, z: 8 });
    return w.chunks.size;
  };
  const small = loadAll(2, 30);
  const big = loadAll(8, 60);
  check('render distance 2 loads fewer chunks than 8',
    small > 0 && big > small && small <= 21);

  check('setRenderDistance clamps to 2..10', (() => {
    const w = new World();
    w.setRenderDistance(99);
    const hi = w.renderDistance === 10;
    w.setRenderDistance(-3);
    return hi && w.renderDistance === 2;
  })());

  const w = new MapWorld({ solidBelow: 10, skyLight: 0 });
  const ctx = { playerPos: { x: 0.5, y: 10, z: 0.5 }, playerAlive: true, isNight: true, skyFactor: 0 };
  const mgr1 = new MobManager(w, mulberry32(53));
  mgr1.peaceful = true;
  mgr1.update(1.05, ctx);
  const mgr2 = new MobManager(w, mulberry32(53));
  mgr2.update(1.05, ctx);
  check('peaceful mode gates hostile spawning',
    mgr1.list.length === 0 && mgr2.list.length === 1);
}

// --- 42. interaction: placing rules ----------------------------------------------------------
suite('42. interaction: placing rules');
{
  // Ground block at (0,10,0); the player stands out of the way so placing on the
  // top face is legal unless a test moves them back.
  function rig(playerPos = { x: 0.5, y: 20, z: 0.5 }) {
    const w = new MapWorld({ solidBelow: 10 });
    w.setBlock(0, 10, 0, BLOCK.STONE);
    const hotbar = new Hotbar();
    const drops = { spawned: [], spawn(s) { this.spawned.push(s); } };
    const it = new Interaction(w, hotbar, drops, { pos: playerPos }, new PlayerStats());
    const eye = { x: 0.5, y: 11.5, z: 0.5 }, down = { x: 0, y: -1, z: 0 };
    it.update(0, eye, down); // acquire the target
    return { w, hotbar, drops, it, eye, down };
  }

  {
    const r = rig();
    r.hotbar.select(5); // cobblestone x64
    let placed = 0;
    r.it.onPlace = () => { placed++; };
    r.it.setPlacing(true);
    check('RMB places the held block on the targeted face',
      r.w.getBlock(0, 11, 0) === BLOCK.COBBLESTONE && r.hotbar.slots[5].count === 63 && placed === 1);
    r.it.update(0.1, r.eye, r.down); // inside the 0.25s repeat window
    check('hold-place waits for the repeat interval', r.hotbar.slots[5].count === 63);
    r.it.update(0.2, r.eye, r.down); // 0.3s elapsed: repeat fires (onto the new top face)
    check('hold-place repeats every 0.25s', r.hotbar.slots[5].count === 62 && placed === 2);
    r.it.setPlacing(false);
  }
  {
    const r = rig({ x: 0.5, y: 11, z: 0.5 }); // standing on the target block
    r.hotbar.select(5);
    check('placing into the player AABB is rejected',
      r.it.tryPlace() === false && r.w.getBlock(0, 11, 0) === BLOCK.AIR);
  }
  {
    const r = rig();
    r.w.setBlock(0, 11, 0, BLOCK.STONE); // face cell already occupied
    r.hotbar.select(5);
    check('placing into an occupied cell is rejected',
      r.it.tryPlace() === false && r.w.getBlock(0, 11, 0) === BLOCK.STONE);
  }
  {
    const r = rig();
    r.w.setBlock(0, 11, 0, BLOCK.WATER); // water is replaceable
    r.hotbar.select(5);
    check('placing replaces water', r.it.tryPlace() === true && r.w.getBlock(0, 11, 0) === BLOCK.COBBLESTONE);
  }
  {
    const r = rig();
    r.hotbar.select(5);
    r.hotbar.removeSelected(64); // empty slot
    check('placing with an empty slot is rejected', r.it.tryPlace() === false);
  }
  {
    const r = rig();
    r.it.update(0.1, null, null); // no ray -> no target
    r.hotbar.select(5);
    check('placing without a target is rejected', r.it.tryPlace() === false);
  }
  {
    const r = rig();
    r.w.setBlock(0, 10, 0, BLOCK.CRAFTING_TABLE);
    r.it.update(0, r.eye, r.down);
    r.hotbar.select(5);
    const used = [];
    r.it.onUseBlock = (hit) => used.push(hit);
    r.it.setPlacing(true);
    check('RMB on a crafting table opens it instead of placing',
      used.length === 1 && used[0].block === BLOCK.CRAFTING_TABLE && r.w.getBlock(0, 11, 0) === BLOCK.AIR);
    r.it.setPlacing(false);
  }
  {
    const r = rig();
    r.w.setBlock(0, 10, 0, BLOCK.FURNACE);
    r.it.update(0, r.eye, r.down);
    const used = [];
    r.it.onUseBlock = (hit) => used.push(hit);
    r.it.setPlacing(true);
    check('RMB on a furnace opens it too', used.length === 1);
    r.it.setPlacing(false);
  }
  {
    const r = rig();
    r.hotbar.slots[0].dur = 1; // one break left
    r.hotbar.select(0);
    let broke = 0;
    r.it.onToolBreak = () => { broke++; };
    r.it.setBreaking(true);
    for (let i = 0; i < 40 && r.w.getBlock(0, 10, 0) !== BLOCK.AIR; i++) r.it.update(0.1, r.eye, r.down);
    check('onToolBreak fires when the tool snaps', broke === 1 && r.hotbar.slots[0] === null);
  }
}

// --- 43. inventory slot ops (mouse + shift-click) ------------------------------------------
suite('43. inventory slot ops');
{
  {
    const inv = new Inventory();
    inv.slots[20] = null;
    check('placeOne moves a tool whole into an empty slot',
      inv.placeOne(0, 20) === true && inv.slots[0] === null &&
      inv.slots[20].id === 'wooden_pickaxe' && inv.slots[20].dur === 60);
  }
  {
    const inv = new Inventory();
    inv.slots[20] = { kind: 'block', id: BLOCK.STONE, count: 1 };
    check('placeOne refuses to move a tool onto an occupied slot',
      inv.placeOne(0, 20) === false && inv.slots[0].id === 'wooden_pickaxe');
  }
  {
    const inv = new Inventory();
    check('placeOne refuses to stack onto a different id',
      inv.placeOne(8, 5) === false && inv.slots[8].count === 64);
    check('placeOne refuses to stack onto a full stack',
      inv.placeOne(8, 8) === false || inv.slots[8].count === 64);
    check('placeOne on an empty source slot is a no-op', inv.placeOne(20, 21) === false);
  }
  {
    const inv = new Inventory();
    inv.slots[20] = null;
    check('placeOne into an empty slot creates a 1-stack',
      inv.placeOne(8, 20) === true && inv.slots[20].count === 1 && inv.slots[8].count === 63);
  }
  {
    const inv = new Inventory();
    inv.slots[9] = { kind: 'block', id: BLOCK.DIRT, count: 1 };
    inv.slots[8].count = 1;
    check('placeOne empties the source at 0',
      inv.placeOne(8, 9) === true && inv.slots[8] === null && inv.slots[9].count === 2);
  }
  {
    const inv = new Inventory();
    check('quickMove sends a tool to the first empty slot in range',
      inv.quickMove(0) === 1 && inv.slots[0] === null && inv.slots[9].id === 'wooden_pickaxe');
  }
  {
    const inv = new Inventory();
    for (let i = HOTBAR_SIZE; i < SLOT_COUNT; i++) inv.slots[i] = { kind: 'block', id: BLOCK.STONE, count: 64 };
    check('quickMove returns 0 when the destination range is full',
      inv.quickMove(0) === 0 && inv.slots[0].id === 'wooden_pickaxe');
  }
  {
    const inv = new Inventory();
    inv.slots[9] = { kind: 'block', id: BLOCK.DIRT, count: 60 };
    check('quickMove tops up partial stacks before using empties',
      inv.quickMove(8) === 64 && inv.slots[9].count === 64 && inv.slots[10].count === 60 && inv.slots[8] === null);
  }
  {
    const inv = new Inventory();
    check('quickMove on an empty slot moves nothing', inv.quickMove(20) === 0);
  }
  {
    const inv = new Inventory();
    check('splitTo refuses an occupied destination', inv.splitTo(8, 7) === 0);
    check('splitTo moves a tool whole', inv.splitTo(0, 20) === 1 && inv.slots[20].dur === 60);
  }
}

// --- 44. mobs: ranged, blaster fuse, burn, caps ----------------------------------------------
suite('44. mobs: ranged, blaster fuse, burn, caps');
{
  const aiCtx = (world, playerPos, over = {}) => ({
    world, playerPos, playerAlive: true, isNight: true,
    rng: mulberry32(7),
    shots: [],
    damagePlayer() {},
    shootArrow(mob, from, to) { this.shots.push([from, to]); },
    ...over,
  });

  { // bowman keeps its 6..12 band and shoots on a 2s cooldown
    const w = new MapWorld({ solidBelow: 10 });
    const p = { x: 0.5, y: 10, z: 0.5 };

    const close = new Mob('bowman', 3.5, 10, 0.5);
    const c1 = aiCtx(w, p);
    tickAI(close, c1);
    check('bowman backs off below 6 blocks',
      close.state === 'chase' && close.moveTarget !== null && close.moveTarget.x > close.pos.x);

    const band = new Mob('bowman', 9.5, 10, 0.5);
    const c2 = aiCtx(w, p);
    tickAI(band, c2);
    const held = band.moveTarget === null && c2.shots.length === 1 && band.shootCd === 2;
    tickAI(band, c2); // still cooling down
    check('bowman holds position in the band and shoots every 2s',
      held && c2.shots.length === 1);

    const far = new Mob('bowman', 14.5, 10, 0.5);
    const c3 = aiCtx(w, p);
    tickAI(far, c3);
    check('bowman closes in beyond 12 blocks',
      far.moveTarget !== null && far.moveTarget.x === p.x && far.moveTarget.z === p.z);
  }

  { // the manager turns a shoot request into a real arrow
    const w = new MapWorld({ solidBelow: 10 });
    const mgr = new MobManager(w, mulberry32(59));
    let shots = 0;
    mgr.onShoot = () => { shots++; };
    mgr.spawn('bowman', 9.5, 10, 0.5);
    mgr.update(0.1, { playerPos: { x: 0.5, y: 10, z: 0.5 }, playerAlive: true, isNight: true, skyFactor: 0 });
    const arrow = mgr.projectiles.list[0];
    check('bowman fires an arrow toward the player at arrow speed',
      mgr.projectiles.list.length === 1 && shots === 1 &&
      Math.abs(arrow.vel.x + 14) < 0.01 && Math.abs(arrow.vel.z) < 0.01);
  }

  { // passive mobs wander instead of chasing
    const w = new MapWorld({ solidBelow: 10 });
    const pig = new Mob('pig', 2.5, 10, 0.5);
    tickAI(pig, aiCtx(w, { x: 0.5, y: 10, z: 0.5 }));
    check('animals wander and never chase the player', pig.state === 'wander');
  }

  { // blaster: fuse arms in range, then explodes
    const w = new MapWorld({ solidBelow: 10 });
    const mgr = new MobManager(w, mulberry32(61));
    const hits = [];
    const booms = [];
    mgr.onPlayerDamage = (n, cause) => hits.push([n, cause]);
    mgr.onExplode = (x, y, z) => booms.push([x, y, z]);
    const b = mgr.spawn('blaster', 2, 10, 0.5);
    const ctx = { playerPos: { x: 0.5, y: 10, z: 0.5 }, playerAlive: true, isNight: true, skyFactor: 0 };
    mgr.update(0.1, ctx);
    const armed = b.fuse > 0;
    for (let i = 0; i < 100 && !b.dead; i++) mgr.update(1 / 60, ctx);
    check('blaster arms its fuse in range and detonates',
      armed && b.dead && b.noLoot && booms.length === 1 &&
      hits.some(([, cause]) => cause === 'explosion'));
  }
  {
    const w = new MapWorld({ solidBelow: 10 });
    const mgr = new MobManager(w, mulberry32(67));
    const b = mgr.spawn('blaster', 2, 10, 0.5);
    const ctx = { playerPos: { x: 0.5, y: 10, z: 0.5 }, playerAlive: true, isNight: true, skyFactor: 0 };
    mgr.update(0.1, ctx);
    b.pos.x = 20; // player escapes the blast radius
    mgr.update(1 / 60, ctx);
    check('blaster fuse cancels beyond 5 blocks', b.fuse === -1 && !b.dead);
  }

  { // burn only under open sky
    const w = new MapWorld({ solidBelow: 10, skyLight: 0 });
    const mgr = new MobManager(w, mulberry32(71));
    const m = mgr.spawn('shambler', 5.5, 10, 0.5);
    m.burnTimer = 0.9;
    mgr.update(1.05, { playerPos: { x: 0.5, y: 10, z: 0.5 }, playerAlive: false, isNight: false, skyFactor: 1 });
    check('sheltered mobs do not burn and reset the burn timer',
      m.hp === m.def.hp && m.burnTimer === 0);
  }

  { // spawn guards
    const w = new MapWorld({ solidBelow: 10 });
    const mgr = new MobManager(w, mulberry32(73));
    check('unknown mob type does not spawn', mgr.spawn('dragon', 0, 10, 0) === null);
    for (let i = 0; i < 25; i++) mgr.spawn('pig', i, 10, 0);
    check('mob cap of 25 blocks further spawns',
      mgr.list.length === 25 && mgr.spawn('pig', 0, 10, 0) === null);
  }

  { // stuck detection flags a mob that cannot make progress
    const w = new MapWorld({ solidBelow: 10 });
    const mgr = new MobManager(w, mulberry32(79));
    for (let y = 10; y <= 12; y++) w.setBlock(1, y, 0, BLOCK.STONE); // wall it can't jump
    const m = mgr.spawn('shambler', 0.5, 10, 0.5);
    const ctx = { playerPos: { x: 0.5, y: 10, z: 0.5 }, playerAlive: false, isNight: false, skyFactor: 0 };
    for (let i = 0; i < 180 && !m.stuckFlag; i++) {
      m.moveTarget = { x: 10, z: 0.5, speed: 2 }; // re-assert past the 10Hz wander
      mgr.update(1 / 60, ctx);
    }
    check('a blocked mob raises stuckFlag within ~2s', m.stuckFlag === true);
  }

  { // passives despawn further out than hostiles
    const w = new MapWorld({ solidBelow: 10 });
    const mgr = new MobManager(w, mulberry32(83));
    const near = mgr.spawn('pig', 70.5, 10, 0.5);
    const far = mgr.spawn('pig', 200.5, 10, 0.5);
    mgr.update(1 / 60, { playerPos: { x: 0.5, y: 10, z: 0.5 }, playerAlive: true, isNight: false, skyFactor: 0 });
    check('passives despawn beyond 96, not 64',
      mgr.list.includes(near) && !mgr.list.includes(far));
  }

  { // corpses linger briefly, then leave the list
    const w = new MapWorld({ solidBelow: 10 });
    const mgr = new MobManager(w, mulberry32(97));
    const m = mgr.spawn('pig', 2.5, 10, 0.5);
    const ctx = { playerPos: { x: 0.5, y: 10, z: 0.5 }, playerAlive: true, isNight: false, skyFactor: 0 };
    mgr.damageMob(m, 99);
    mgr.update(0.5, ctx);
    const lingers = mgr.list.includes(m);
    mgr.update(0.5, ctx); // 1s total: past the 0.8s death animation
    check('dead mobs are removed after the death animation',
      lingers && !mgr.list.includes(m));
  }

  { // arrows hitting the player report through the manager
    const w = new MapWorld({ solidBelow: 10 });
    const mgr = new MobManager(w, mulberry32(101));
    const hits = [];
    mgr.onPlayerDamage = (n, cause) => hits.push([n, cause]);
    mgr.projectiles.spawn(0.5, 11, 0.5, { x: 0, y: 0, z: 0 });
    mgr.update(1 / 60, { playerPos: { x: 0.5, y: 10, z: 0.5 }, playerAlive: true, isNight: false, skyFactor: 0 });
    check('an arrow hit damages the player as bowman damage',
      hits.length === 1 && hits[0][0] === 3 && hits[0][1] === 'bowman');
  }

  { // chunk-lit passive population
    const grassWorld = new MapWorld({ solidBelow: 10 });
    const mgr = new MobManager(grassWorld, mulberry32(89));
    mgr.spawner.passiveSpawnForChunk = () => [{ type: 'cow', x: 1.5, y: 41, z: 1.5 }];
    mgr.onChunkLit({ cx: 0, cz: 0 });
    check('onChunkLit spawns the chunk passives',
      mgr.passives().length === 1 && mgr.list[0].type === 'cow');
  }
}

// --- 45. world streaming hooks ------------------------------------------------------------
suite('45. world streaming hooks');
{
  {
    const a = flatChunk(0, 0, 40);
    const w = worldWith(a);
    const events = [];
    w.onBlockChanged = (x, y, z, prev, next) => events.push([x, y, z, prev, next]);
    const touched = w.bulkSet([
      { x: 1, y: 41, z: 1, id: BLOCK.STONE },
      { x: 2, y: 41, z: 1, id: BLOCK.AIR },   // already air: skipped
      { x: 3, y: -1, z: 1, id: BLOCK.STONE }, // out of bounds: skipped
      { x: 99, y: 41, z: 1, id: BLOCK.STONE },// unloaded chunk: skipped
    ]);
    check('bulkSet fires onBlockChanged once per real edit',
      touched === 1 && events.length === 1 && events[0][4] === BLOCK.STONE);
  }
  {
    const w = new World();
    w.setRenderDistance(2);
    for (let i = 0; i < 30; i++) w.update({ x: 8, y: 50, z: 8 });
    const before = w.chunks.size;
    const unloaded = [];
    w.onChunkUnload = (c) => unloaded.push(c);
    for (let i = 0; i < 5; i++) w.update({ x: 4008, y: 50, z: 8 }); // walk far away
    check('chunks beyond renderDistance + 3 unload',
      before > 0 && unloaded.length === before && !w.chunks.has('0,0'));
  }
}

// --- 46. persistence: IndexedDB store -----------------------------------------------------
suite('46. persistence: IndexedDB store');
{
  // Minimal in-memory IndexedDB with the surface world/save.js uses:
  // open + onupgradeneeded, transactions with oncomplete, and
  // put/get/clear/count/openCursor requests resolving on their own ticks.
  function fakeIndexedDB() {
    const databases = new Map();

    function makeRequest(t, compute) {
      const r = { onsuccess: null, onerror: null, result: undefined };
      t._pending++;
      setTimeout(() => {
        r.result = compute();
        t._pending--;
        if (r.onsuccess) r.onsuccess();
        if (t._pending === 0) setTimeout(t._settle, 0);
      }, 0);
      return r;
    }

    function makeCursorRequest(t, map) {
      const entries = [...map.entries()];
      const r = { onsuccess: null, onerror: null, result: null };
      let i = 0;
      t._pending++;
      const step = () => {
        if (i < entries.length) {
          const [key, value] = entries[i++];
          r.result = { key, value, continue: () => setTimeout(step, 0) };
        } else {
          r.result = null;
          t._pending--;
          setTimeout(t._settle, 0);
        }
        if (r.onsuccess) r.onsuccess();
      };
      setTimeout(step, 0);
      return r;
    }

    function makeStore(map, t) {
      return {
        put(value, key) { return makeRequest(t, () => { map.set(key, value); return key; }); },
        get(key) { return makeRequest(t, () => map.get(key)); },
        clear() { return makeRequest(t, () => { map.clear(); return undefined; }); },
        count() { return makeRequest(t, () => map.size); },
        openCursor() { return makeCursorRequest(t, map); },
      };
    }

    function makeDB(version) {
      const stores = new Map();
      const db = {
        version,
        closed: false,
        createObjectStore(name) { stores.set(name, new Map()); },
        close() { db.closed = true; },
        transaction(name) {
          const t = { oncomplete: null, onerror: null, _pending: 0, _done: false };
          t._settle = () => {
            if (t._done || t._pending > 0) return;
            t._done = true;
            if (t.oncomplete) t.oncomplete();
          };
          t.objectStore = (n) => makeStore(stores.get(n), t);
          setTimeout(t._settle, 0);
          return t;
        },
      };
      return db;
    }

    return {
      open(name, version) {
        const req = { onupgradeneeded: null, onsuccess: null, onerror: null, result: null, error: null };
        setTimeout(() => {
          const fresh = !databases.has(name);
          if (fresh) databases.set(name, makeDB(version));
          req.result = databases.get(name);
          if (fresh && req.onupgradeneeded) req.onupgradeneeded();
          if (req.onsuccess) req.onsuccess();
        }, 0);
        return req;
      },
    };
  }

  const bytes = new Uint8Array(4);
  bytes[2] = BLOCK.TORCH;
  const save = { meta: { version: 1, seed: 5, worldTime: 12.5 }, chunks: new Map([['0,0', bytes]]) };

  globalThis.indexedDB = fakeIndexedDB();
  check('nothing is saved before the first write', (await hasSave()) === false);
  check('readSave with no meta returns null', (await readSave()) === null);
  check('writeSave reports success', (await writeSave(save)) === true);
  check('hasSave sees the written meta', (await hasSave()) === true);

  const loaded = await readSave();
  check('readSave round-trips meta and chunk bytes',
    loaded !== null && loaded.meta.seed === 5 && loaded.meta.worldTime === 12.5 &&
    loaded.chunks.size === 1 && loaded.chunks.get('0,0')[2] === BLOCK.TORCH);

  // Overwriting replaces the chunk set rather than merging with the old one.
  await writeSave({ meta: { version: 1, seed: 6, worldTime: 1 }, chunks: new Map([['1,0', bytes]]) });
  const second = await readSave();
  check('a second write replaces the previous chunks',
    second.meta.seed === 6 && second.chunks.size === 1 && second.chunks.has('1,0'));

  await clearSave();
  check('clearSave wipes meta and chunks',
    (await hasSave()) === false && (await readSave()) === null);

  // No IndexedDB (private mode / node): every entry point degrades quietly.
  const warn = console.warn;
  console.warn = () => {};
  delete globalThis.indexedDB;
  const noStore =
    (await writeSave(save)) === false &&
    (await readSave()) === null &&
    (await hasSave()) === false;
  await clearSave(); // must not throw
  console.warn = warn;
  check('missing IndexedDB degrades to no-save instead of throwing', noStore);
}

// --- 47. controller (pointer lock, look, walk/fly) --------------------------------------------
suite('47. controller (pointer lock, look, walk/fly)');
{
  // Stub the two DOM objects the controller listens on: a canvas-ish element
  // and `document` (pointer lock + input events).
  function fakeTarget(extra = {}) {
    const handlers = new Map();
    return {
      ...extra,
      handlers,
      addEventListener(type, fn) {
        if (!handlers.has(type)) handlers.set(type, []);
        handlers.get(type).push(fn);
      },
      fire(type, ev = {}) {
        for (const fn of handlers.get(type) || []) fn(ev);
      },
    };
  }

  // The controller keeps `document` listeners for its lifetime, so the stub
  // stays installed for the whole suite and is removed at the end.
  const prevDocument = globalThis.document;

  function rig() {
    let lockRequests = 0;
    const dom = fakeTarget({ requestPointerLock() { lockRequests++; } });
    const doc = fakeTarget({ pointerLockElement: null });
    globalThis.document = doc;
    const physics = new PlayerPhysics(new MapWorld({ solidBelow: 10 }), { x: 0.5, y: 10, z: 0.5 });
    const c = new Controller(dom, physics);
    const lock = () => { doc.pointerLockElement = dom; doc.fire('pointerlockchange'); };
    const unlock = () => { doc.pointerLockElement = null; doc.fire('pointerlockchange'); };
    return { dom, doc, c, physics, lock, unlock, locks: () => lockRequests };
  }

  {
    const r = rig();
    r.dom.fire('click');
    check('clicking an unlocked canvas requests pointer lock', r.locks() === 1);
    const seen = [];
    r.c.onLockChange = (v) => seen.push(v);
    r.lock();
    r.dom.fire('click'); // already locked: no second request
    check('pointer lock state and callback follow the document',
      r.c.locked === true && r.locks() === 1 && seen.join(',') === 'true');
    r.c.keys.add('KeyW');
    r.unlock();
    check('losing lock clears held keys and notifies',
      r.c.locked === false && r.c.keys.size === 0 && seen.join(',') === 'true,false');
  }
  {
    const r = rig();
    r.doc.fire('mousemove', { movementX: 100, movementY: 0 });
    const ignoredWhileUnlocked = r.c.yaw === 0;
    r.lock();
    r.doc.fire('mousemove', { movementX: 100, movementY: 0 }); // Chrome's spurious first event
    const skippedFirst = r.c.yaw === 0;
    r.doc.fire('mousemove', { movementX: 400, movementY: 0 }); // spike: discarded
    const spikeDropped = r.c.yaw === 0;
    r.doc.fire('mousemove', { movementX: 100, movementY: 40 });
    check('mouse look ignores unlocked, first and spiked moves',
      ignoredWhileUnlocked && skippedFirst && spikeDropped &&
      Math.abs(r.c.yaw - -0.25) < 1e-9 && Math.abs(r.c.pitch - -0.1) < 1e-9);
    for (let i = 0; i < 20; i++) r.doc.fire('mousemove', { movementX: 0, movementY: -100 });
    check('pitch clamps just short of straight up', r.c.pitch < Math.PI / 2 && r.c.pitch > Math.PI / 2 - 0.02);
  }
  {
    const r = rig();
    r.lock();
    r.doc.fire('keydown', { code: 'KeyW' });
    r.doc.fire('keydown', { code: 'KeyD' });
    const held = r.c.keys.has('KeyW') && r.c.keys.has('KeyD');
    r.doc.fire('keyup', { code: 'KeyD' });
    check('keydown/keyup track held keys', held && !r.c.keys.has('KeyD'));
  }
  {
    const r = rig();
    r.doc.fire('keydown', { code: 'KeyF' }); // unlocked: no mode change
    const stillWalking = r.c.mode === 'walk';
    r.lock();
    r.doc.fire('keydown', { code: 'KeyF' });
    const eye = r.c.eyePos();
    check('F toggles fly mode only while locked',
      stillWalking && r.c.mode === 'fly' && Math.abs(eye.y - (10 + EYE_HEIGHT)) < 1e-9 &&
      r.physics.vel.y === 0);
    check('fly feet sit one eye height below the camera',
      Math.abs(r.c.feetPos().y - 10) < 1e-9 && r.c.feetPos().x === r.c.flyPos.x);
    r.c.flyPos.y += 5;
    r.doc.fire('keydown', { code: 'KeyF' });
    check('toggling back drops the player at the fly position',
      r.c.mode === 'walk' && Math.abs(r.physics.pos.y - 15) < 1e-9 &&
      Math.abs(r.c.feetPos().y - 15) < 1e-9);
  }
  {
    const r = rig();
    r.c.update(1 / 60); // unlocked: paused
    check('update is a no-op while unlocked', r.physics.pos.y === 10 && r.physics.vel.y === 0);
  }
  {
    const r = rig();
    r.lock();
    r.c.keys.add('KeyW');
    for (let i = 0; i < 60; i++) r.c.update(1 / 60);
    check('walking forward moves along -Z at yaw 0',
      r.physics.pos.z < -1 && Math.abs(r.physics.pos.x - 0.5) < 1e-9 &&
      Math.abs(r.c.flyPos.z - r.physics.pos.z) < 1e-9);
  }
  {
    const r = rig();
    r.lock();
    r.doc.fire('keydown', { code: 'KeyF' }); // fly
    r.c.keys.add('KeyW');
    r.c.keys.add('KeyD'); // diagonal: normalized to unit speed
    r.c.keys.add('Space');
    r.c.update(0.5);
    const flatDist = Math.hypot(r.c.flyPos.x - 0.5, r.c.flyPos.z - 0.5);
    const rise = r.c.flyPos.y - (10 + EYE_HEIGHT);
    check('fly moves 20 blocks/s (diagonals normalized) and Space rises',
      Math.abs(flatDist - 10) < 1e-9 && Math.abs(rise - 10) < 1e-9);
    r.c.keys.add('ShiftLeft');
    r.c.keys.delete('KeyW');
    r.c.keys.delete('KeyD');
    r.c.keys.delete('Space');
    r.c.keys.add('KeyC');
    const y0 = r.c.flyPos.y;
    r.c.update(0.5);
    check('Shift sprints at 3x and C descends', Math.abs(y0 - r.c.flyPos.y - 30) < 1e-9);
  }
  {
    const r = rig();
    r.c.yaw = Math.PI / 2;
    const d = r.c.lookDir();
    check('lookDir is a unit vector following yaw/pitch',
      Math.abs(Math.hypot(d.x, d.y, d.z) - 1) < 1e-9 && Math.abs(d.x - -1) < 1e-9 &&
      Math.abs(d.z) < 1e-9);
  }

  if (prevDocument === undefined) delete globalThis.document;
  else globalThis.document = prevDocument;
}

// --- 48. misc helpers -----------------------------------------------------------------------
suite('48. misc helpers');
{
  const n = new SimplexNoise(SEED);
  let maxAbs = 0, same = true;
  for (let i = 0; i < 2000; i++) {
    const x = i * 0.13, y = i * 0.07, z = i * 0.011;
    const v = n.fbm3(x, y, z, 4);
    maxAbs = Math.max(maxAbs, Math.abs(v));
    if (v !== n.fbm3(x, y, z, 4)) same = false;
  }
  check(`fbm3 is deterministic and within [-1,1] (max ${maxAbs.toFixed(4)})`, same && maxAbs <= 1);
  check('fbm3 is not degenerate', maxAbs > 0.1);
  check('fbm2 octave count changes the result', n.fbm2(3.5, 1.5, 1) !== n.fbm2(3.5, 1.5, 4));

  check('Chunk.index matches the y/z/x layout',
    Chunk.index(0, 0, 0) === 0 && Chunk.index(1, 2, 3) === 2 * CHUNK_AREA + 3 * CHUNK_X + 1);
  const c = new Chunk(0, 0);
  check('inBounds rejects out-of-range coordinates',
    c.inBounds(0, 0, 0) && c.inBounds(15, 127, 15) &&
    !c.inBounds(-1, 0, 0) && !c.inBounds(16, 0, 0) &&
    !c.inBounds(0, -1, 0) && !c.inBounds(0, WORLD_H, 0) && !c.inBounds(0, 0, 16));
}

// --- summary ------------------------------------------------------------------
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
