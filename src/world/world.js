// world/world.js — chunk store + streaming. DOM-free, three-free (renderer talks
// through onChunkReady/onChunkUnload callbacks). Every block edit goes through
// setBlock — the future multiplayer/redstone hook: a single path to network or
// to fire block-update events from. M4 wires onBlockChanged (water scheduling +
// falling-block checks in main.js) — it fires ONLY from setBlock edits, never
// from chunk generation (generateChunk writes Chunk.set directly), so worldgen
// oceans and terrain sand don't churn. onUpdate(dt) runs once per update()
// call; main.js uses it to tick the water queue from the world tick.
// M3 lighting: chunks are flood-lit by world/lighting.js once their 4 horizontal
// neighbors are loaded (budgeted per update). getSky/getBlk are the cross-chunk
// light accessors used by lighting + mesher; missing or unlit chunks read as
// sky 15 / blk 0 (open-sky assumption at the streaming edge). setBlock relights
// the owning chunk from scratch and relights a neighbor only when the shared
// border's light actually changed (light decays to 0 within 15 cells, so one
// hop is provably enough — a full cascade is impossible).

import { CHUNK_X, CHUNK_Z, WORLD_H, CHUNK_AREA, RENDER_DISTANCE } from '../core/config.js';
import { Chunk } from './chunk.js';
import { generateChunk } from './worldgen.js';
import { BLOCK, isSolid } from './blocks.js';
import { lightChunk } from './lighting.js';
import { reportErrorOnce } from '../core/errors.js';

const GEN_BUDGET = 4;   // chunks generated per update call
const LIGHT_BUDGET = 4; // chunks lit per update call

export class World {
  constructor() {
    this.chunks = new Map(); // "cx,cz" -> Chunk
    this.onChunkReady = null;
    this.onChunkUnload = null;
    this.onBlockChanged = null; // callback(x, y, z, prev, next) — M4 water/falling
    this.onUpdate = null;       // callback(dt) — M4 water queue tick
    this.onChunkLit = null;     // callback(chunk) first time a chunk lights — M6 passive spawns
    this.renderDistance = RENDER_DISTANCE; // M7 pause-menu slider (2..10)
    this.pendingOverlay = null; // M7 save: Map<"cx,cz", Uint8Array> applied on generate
    this._last = null;      // 1-entry chunk lookup cache for accessor hot loops
    this._snap = null;      // reusable border-light snapshot for setBlock relights
    this._failed = new Set(); // "cx,cz" of chunks whose generation threw
  }

  // Live-applied by the pause menu: update() streams by this radius and the
  // unload radius follows.
  setRenderDistance(n) {
    this.renderDistance = Math.max(2, Math.min(10, Math.round(n)));
  }

  // Fast chunk lookup: border scans hit the same chunk thousands of times in a
  // row, so a 1-entry cache beats string keys. Misses are not cached (tests
  // poke this.chunks directly); the cache is dropped whenever update() mutates
  // the map.
  _chunkAt(cx, cz) {
    const l = this._last;
    if (l && l.cx === cx && l.cz === cz) return l.c;
    const c = this.chunks.get(cx + ',' + cz) || null;
    if (c) this._last = { cx, cz, c };
    return c;
  }

  getBlock(x, y, z) {
    if (y < 0 || y >= WORLD_H) return BLOCK.AIR;
    const cx = Math.floor(x / CHUNK_X), cz = Math.floor(z / CHUNK_Z);
    const c = this._chunkAt(cx, cz);
    if (!c) return BLOCK.AIR; // air outside loaded chunks
    return c.get(x - cx * CHUNK_X, y, z - cz * CHUNK_Z);
  }

  // Light accessors. Unloaded/unlit chunks: sky 15 (open-sky assumption) / blk 0.
  getSky(x, y, z) {
    if (y >= WORLD_H) return 15;
    if (y < 0) return 0;
    const cx = Math.floor(x / CHUNK_X), cz = Math.floor(z / CHUNK_Z);
    const c = this._chunkAt(cx, cz);
    if (!c || !c.lit) return 15;
    return c.sky[y * CHUNK_AREA + (z - cz * CHUNK_Z) * CHUNK_X + (x - cx * CHUNK_X)];
  }

  getBlk(x, y, z) {
    if (y < 0 || y >= WORLD_H) return 0;
    const cx = Math.floor(x / CHUNK_X), cz = Math.floor(z / CHUNK_Z);
    const c = this._chunkAt(cx, cz);
    if (!c || !c.lit) return 0;
    return c.blk[y * CHUNK_AREA + (z - cz * CHUNK_Z) * CHUNK_X + (x - cx * CHUNK_X)];
  }

  // Physics view of the world: below y=0 is solid, above y=127 is not, and
  // unloaded chunks are solid so the player can never fall out of the world.
  isSolidForPhysics(x, y, z) {
    if (y < 0) return true;
    if (y >= WORLD_H) return false;
    const cx = Math.floor(x / CHUNK_X), cz = Math.floor(z / CHUNK_Z);
    const c = this._chunkAt(cx, cz);
    if (!c) return true;
    return isSolid(c.get(x - cx * CHUNK_X, y, z - cz * CHUNK_Z));
  }

  setBlock(x, y, z, id) {
    if (y < 0 || y >= WORLD_H) return false;
    const cx = Math.floor(x / CHUNK_X), cz = Math.floor(z / CHUNK_Z);
    const c = this.chunks.get(cx + ',' + cz);
    if (!c) return false;
    const lx = x - cx * CHUNK_X, lz = z - cz * CHUNK_Z;
    const prev = c.get(lx, y, lz);
    c.set(lx, y, lz, id);
    c.edited = true; // M7 persistence: only edited chunks are saved
    this._relightEdit(c);
    // Border edits change the neighbor's visible mesh too.
    if (lx === 0) this._dirty(cx - 1, cz);
    if (lx === CHUNK_X - 1) this._dirty(cx + 1, cz);
    if (lz === 0) this._dirty(cx, cz - 1);
    if (lz === CHUNK_Z - 1) this._dirty(cx, cz + 1);
    if (this.onBlockChanged && prev !== id) this.onBlockChanged(x, y, z, prev, id);
    return true;
  }

  // Bulk edits (M6 explosions): raw chunk.set for every edit, then ONE relight
  // per affected chunk (vs setBlock's per-edit relight). Neighbor meshes are
  // dirtied conservatively, and onBlockChanged fires per edit afterwards so
  // water/falling-block hooks stay consistent. Returns affected-chunk count.
  bulkSet(edits) {
    const touched = new Map();
    const fired = [];
    for (const e of edits) {
      if (e.y < 0 || e.y >= WORLD_H) continue;
      const cx = Math.floor(e.x / CHUNK_X), cz = Math.floor(e.z / CHUNK_Z);
      const c = this.chunks.get(cx + ',' + cz);
      if (!c) continue;
      const lx = e.x - cx * CHUNK_X, lz = e.z - cz * CHUNK_Z;
      const prev = c.get(lx, e.y, lz);
      if (prev === e.id) continue;
      c.set(lx, e.y, lz, e.id);
      c.edited = true; // M7 persistence
      touched.set(cx + ',' + cz, c);
      fired.push([e.x, e.y, e.z, prev, e.id]);
    }
    for (const c of touched.values()) {
      this._relightEdit(c);
      this._dirty(c.cx - 1, c.cz); this._dirty(c.cx + 1, c.cz);
      this._dirty(c.cx, c.cz - 1); this._dirty(c.cx, c.cz + 1);
    }
    if (this.onBlockChanged) {
      for (const [x, y, z, prev, next] of fired) this.onBlockChanged(x, y, z, prev, next);
    }
    return touched.size;
  }

  // Relight the edited chunk from scratch; relight a horizontal neighbor only
  // if the edit actually changed light on the shared border (snapshot diff —
  // cheap and exact, so cave edits far from any border cost one relight, not
  // five). Light can't cross two borders (decays to 0 in 15 steps), so a
  // single hop is sufficient.
  _relightEdit(c) {
    if (!c.lit) return; // update() lights it once surrounded; neighbors remesh then
    const snap = this._snap || (this._snap = new Uint8Array(8 * WORLD_H * CHUNK_X));
    let o = 0;
    for (const arr of [c.sky, c.blk]) {
      for (let y = 0; y < WORLD_H; y++) {
        for (let lz = 0; lz < CHUNK_Z; lz++) {
          snap[o++] = arr[y * CHUNK_AREA + lz * CHUNK_X];
          snap[o++] = arr[y * CHUNK_AREA + lz * CHUNK_X + CHUNK_X - 1];
        }
        for (let lx = 0; lx < CHUNK_X; lx++) {
          snap[o++] = arr[y * CHUNK_AREA + lx];
          snap[o++] = arr[y * CHUNK_AREA + (CHUNK_Z - 1) * CHUNK_X + lx];
        }
      }
    }
    lightChunk(this, c);
    let xMin = false, xMax = false, zMin = false, zMax = false;
    o = 0;
    for (const arr of [c.sky, c.blk]) {
      for (let y = 0; y < WORLD_H; y++) {
        for (let lz = 0; lz < CHUNK_Z; lz++) {
          if (snap[o++] !== arr[y * CHUNK_AREA + lz * CHUNK_X]) xMin = true;
          if (snap[o++] !== arr[y * CHUNK_AREA + lz * CHUNK_X + CHUNK_X - 1]) xMax = true;
        }
        for (let lx = 0; lx < CHUNK_X; lx++) {
          if (snap[o++] !== arr[y * CHUNK_AREA + lx]) zMin = true;
          if (snap[o++] !== arr[y * CHUNK_AREA + (CHUNK_Z - 1) * CHUNK_X + lx]) zMax = true;
        }
      }
    }
    if (xMin) this._relightNeighbor(c.cx - 1, c.cz);
    if (xMax) this._relightNeighbor(c.cx + 1, c.cz);
    if (zMin) this._relightNeighbor(c.cx, c.cz - 1);
    if (zMax) this._relightNeighbor(c.cx, c.cz + 1);
  }

  _relightNeighbor(cx, cz) {
    const n = this.chunks.get(cx + ',' + cz);
    if (n && n.lit) { lightChunk(this, n); n.dirty = true; }
  }

  _dirty(cx, cz) {
    const c = this.chunks.get(cx + ',' + cz);
    if (c) c.dirty = true;
  }

  // Stream chunks around centerPos: generate missing nearest-first (budgeted),
  // then light unlit chunks whose 4 horizontal neighbors are loaded (budgeted),
  // then unload ones beyond renderDistance + 3. dt drives the onUpdate tick
  // (M4 water queue).
  update(centerPos, dt = 0) {
    if (this.onUpdate) this.onUpdate(dt);
    const ccx = Math.floor(centerPos.x / CHUNK_X);
    const ccz = Math.floor(centerPos.z / CHUNK_Z);
    const rd = this.renderDistance;

    const missing = [];
    for (let dz = -rd; dz <= rd; dz++) {
      for (let dx = -rd; dx <= rd; dx++) {
        const d2 = dx * dx + dz * dz;
        if (d2 > rd * rd) continue;
        const cx = ccx + dx, cz = ccz + dz;
        const key = cx + ',' + cz;
        if (!this.chunks.has(key) && !this._failed.has(key)) missing.push({ cx, cz, d2 });
      }
    }
    missing.sort((a, b) => a.d2 - b.d2);

    for (let i = 0; i < Math.min(GEN_BUDGET, missing.length); i++) {
      const { cx, cz } = missing[i];
      const chunk = new Chunk(cx, cz);
      try {
        generateChunk(chunk);
        // M7 persistence: overlay saved edits for this chunk, if any.
        const saved = this.pendingOverlay && this.pendingOverlay.get(cx + ',' + cz);
        if (saved) {
          chunk.data.set(saved);
          chunk.edited = true;
        }
      } catch (e) {
        // Skip and blacklist: retrying every update would rethrow forever and
        // starve the generation budget for chunks that can still load.
        console.error('chunkgen failed at', cx, cz, e);
        this._failed.add(cx + ',' + cz);
        reportErrorOnce('chunkgen', 'chunk generation', e,
          'Some chunks failed to generate — see console');
        continue;
      }
      this.chunks.set(cx + ',' + cz, chunk);
      if (this.onChunkReady) this.onChunkReady(chunk);
    }

    // Light any unlit chunk whose 4 horizontal neighbors are loaded. Newly lit
    // chunks remesh; their neighbors remesh too so border sampling picks up
    // the fresh light arrays.
    let lightBudget = LIGHT_BUDGET;
    for (const c of this.chunks.values()) {
      if (lightBudget <= 0) break;
      if (c.lit) continue;
      if (!this.chunks.has((c.cx - 1) + ',' + c.cz) ||
          !this.chunks.has((c.cx + 1) + ',' + c.cz) ||
          !this.chunks.has(c.cx + ',' + (c.cz - 1)) ||
          !this.chunks.has(c.cx + ',' + (c.cz + 1))) continue;
      try {
        lightChunk(this, c);
      } catch (e) {
        // An unlit chunk still renders (light accessors default to open sky),
        // so mark it lit and move on rather than throwing out of the frame.
        console.error('lighting failed at', c.cx, c.cz, e);
        reportErrorOnce('lighting', 'chunk lighting', e,
          'Some chunks failed to light — see console');
        c.lit = true;
        lightBudget--;
        continue;
      }
      c.dirty = true;
      this._dirty(c.cx - 1, c.cz); this._dirty(c.cx + 1, c.cz);
      this._dirty(c.cx, c.cz - 1); this._dirty(c.cx, c.cz + 1);
      if (this.onChunkLit) this.onChunkLit(c); // M6 passive mob population
      lightBudget--;
    }

    const limit = rd + 3;
    for (const [key, c] of this.chunks) {
      const dx = c.cx - ccx, dz = c.cz - ccz;
      if (dx * dx + dz * dz > limit * limit) {
        this.chunks.delete(key);
        if (this.onChunkUnload) this.onChunkUnload(c);
      }
    }
    this._last = null; // chunk map may have changed; drop the lookup cache
  }
}
