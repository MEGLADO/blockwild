// world/waterflow.js — simplified flowing water. DOM-free (node tests).
//
// Water is 8 block ids: source (level 0) + flowing levels 1..7 (blocks.js).
// Rules when a queued cell holding level L is processed:
//   decay  — flowing cell (L>0) with no water above AND no horizontal neighbor
//            of level < L -> air. Sources (L==0) never decay.
//   fall   — below is air -> below becomes water1 (from a source) or keeps the
//            same level (falling columns stay flowing, capped at 7).
//   spread — below is solid and L<7 -> each horizontal air neighbor gets L+1.
//            (Below water -> nothing: falling into a pool just stops. Levels
//            don't equalize between neighbors. Deliberate simplifications.)
// After any change the changed cell + 6 neighbors are re-scheduled; a processed
// cell can't run again within MIN_INTERVAL (0.15s). External edits reach us via
// world.setBlock's onBlockChanged hook (main.js wiring) — never from chunk
// generation, which writes chunks directly without setBlock, so worldgen oceans
// don't churn. Players can't place water yet (no bucket — M7). Oceans stay put
// because sources adjacent to water/land have no air to spread into; a source
// next to mined-out air DOES flow in, MC-style.
//
// Backpressure: at most BUDGET (128) cells per update() call and MAX_QUEUE
// (4096) queued cells — excess schedules are dropped.

import { WORLD_H } from '../core/config.js';
import { cellKey } from '../core/keys.js';
import { BLOCK, isWater, isSolid, waterLevel, waterIdForLevel } from './blocks.js';

const BUDGET = 128;
const MAX_QUEUE = 4096;
const MIN_INTERVAL = 0.15; // seconds between two runs of the same cell

const NEIGHBORS6 = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const NEIGHBORS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]]; // horizontal

export class WaterFlow {
  constructor(world) {
    this.world = world;
    this.queue = [];          // [{x,y,z,k,t}] — t = eligible time
    this.queued = new Set();  // "x,y,z" dedupe
    this.lastRun = new Map(); // "x,y,z" -> last processed time
    this.time = 0;
  }

  schedule(x, y, z) {
    if (y < 0 || y >= WORLD_H) return;
    const k = cellKey(x, y, z);
    if (this.queued.has(k)) return;
    if (this.queue.length >= MAX_QUEUE) return; // drop excess (ocean churn guard)
    const last = this.lastRun.get(k);
    const t = last === undefined ? this.time : Math.max(this.time, last + MIN_INTERVAL);
    this.queued.add(k);
    this.queue.push({ x, y, z, k, t });
  }

  // world.setBlock hook: a cell changed to/from water, or a solid neighbor of
  // water changed -> re-evaluate the cell and everything touching it.
  onBlockChanged(x, y, z, prev, next) {
    if (!isWater(prev) && !isWater(next) && !this._touchesWater(x, y, z)) return;
    this.schedule(x, y, z);
    for (const [dx, dy, dz] of NEIGHBORS6) this.schedule(x + dx, y + dy, z + dz);
  }

  _touchesWater(x, y, z) {
    for (const [dx, dy, dz] of NEIGHBORS6) {
      if (isWater(this.world.getBlock(x + dx, y + dy, z + dz))) return true;
    }
    return false;
  }

  update(dt) {
    this.time += dt;
    const q = this.queue;
    this.queue = []; // cells scheduled during processing land in the new queue
    let budget = BUDGET;
    for (const e of q) {
      if (budget > 0 && e.t <= this.time) {
        this.queued.delete(e.k);
        this.lastRun.set(e.k, this.time);
        this._process(e.x, e.y, e.z);
        budget--;
      } else {
        this.queue.push(e);
      }
    }
  }

  _process(x, y, z) {
    const id = this.world.getBlock(x, y, z);
    if (!isWater(id)) return;
    const L = waterLevel(id);

    // Decay: flowing cell cut off from its feed dries up.
    if (L > 0) {
      let fed = isWater(this.world.getBlock(x, y + 1, z));
      if (!fed) {
        for (const [dx, dz] of NEIGHBORS4) {
          const n = this.world.getBlock(x + dx, y, z + dz);
          if (isWater(n) && waterLevel(n) < L) { fed = true; break; }
        }
      }
      if (!fed) { this._set(x, y, z, BLOCK.AIR); return; }
    }

    const below = this.world.getBlock(x, y - 1, z);
    if (below === BLOCK.AIR) {
      // Falling: source spawns a level-1 column; flowing water keeps its level.
      this._set(x, y - 1, z, L === 0 ? waterIdForLevel(1) : id);
      return;
    }
    if (isSolid(below) && L < 7) {
      for (const [dx, dz] of NEIGHBORS4) {
        if (this.world.getBlock(x + dx, y, z + dz) === BLOCK.AIR) {
          this._set(x + dx, y, z + dz, waterIdForLevel(L + 1));
        }
      }
    }
  }

  _set(x, y, z, id) {
    this.world.setBlock(x, y, z, id);
    this.schedule(x, y, z);
    for (const [dx, dy, dz] of NEIGHBORS6) this.schedule(x + dx, y + dy, z + dz);
  }
}
