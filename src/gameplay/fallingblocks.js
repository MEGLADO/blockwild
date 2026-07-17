// gameplay/fallingblocks.js — sand/gravel gravity entities. DOM-free state
// (node tests); render/fallingrenderer.js draws the list like drops at scale 1.
//
// Trigger: world.setBlock's onBlockChanged hook (wired in main.js) re-checks
// the changed cell itself (placed sand/gravel) and the cell above it (support
// removed). Chunk generation never goes through setBlock, so terrain sand is
// stable until edited near. A block with `falls` (blocks.js) whose below cell
// is non-solid (air/water/torch/...) becomes a falling entity.
//
// Entity: vertical-only gravity 28, substeps of 0.25 so torch cells can't be
// tunneled through. Each step inspects the voxel the cube's bottom is inside:
//   air/water      -> keep falling (water is replaced on landing)
//   other non-solid (torch) -> break into a drop
//   solid          -> rest on top: setBlock into the cell above if free
//                     (air/water), else failsafe drop (cell occupied)
// Landing setBlock re-fires the hook, so stacked columns chain-collapse.

import { BLOCK, BLOCKS, isSolid, isWater } from '../world/blocks.js';

const GRAVITY = 28;
const TERMINAL = -40;
const STEP = 0.25;

export class FallingBlocks {
  constructor(world, drops) {
    this.world = world;
    this.drops = drops; // may be null in tests (drops then vanish)
    this.list = [];     // [{block, pos:{x,y,z}, vy}] — pos.y = cube bottom
  }

  onBlockChanged(x, y, z, prev, next) {
    this._maybeFall(x, y, z);     // the edit itself placed sand/gravel
    this._maybeFall(x, y + 1, z); // the edit removed a support
  }

  _maybeFall(x, y, z) {
    const id = this.world.getBlock(x, y, z);
    const def = BLOCKS[id];
    if (!def || !def.falls) return;
    if (isSolid(this.world.getBlock(x, y - 1, z))) return;
    this.world.setBlock(x, y, z, BLOCK.AIR);
    this.list.push({ block: id, pos: { x: x + 0.5, y, z: z + 0.5 }, vy: 0 });
  }

  update(dt) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const e = this.list[i];
      e.vy = Math.max(e.vy - GRAVITY * dt, TERMINAL);
      let remaining = e.vy * dt; // negative
      let done = false, toDrop = false;
      while (remaining < 0) {
        const step = Math.max(remaining, -STEP);
        remaining -= step;
        e.pos.y += step;
        const cx = Math.floor(e.pos.x), cy = Math.floor(e.pos.y), cz = Math.floor(e.pos.z);
        const id = this.world.getBlock(cx, cy, cz);
        if (id === BLOCK.AIR || isWater(id)) continue;
        done = true;
        if (!isSolid(id)) { // torch or other non-solid: break into a drop
          toDrop = true;
        } else {
          const target = this.world.getBlock(cx, cy + 1, cz);
          e.pos.y = cy + 1;
          if (target === BLOCK.AIR || isWater(target)) {
            this.world.setBlock(cx, cy + 1, cz, e.block); // chains via the hook
          } else {
            toDrop = true; // occupied: failsafe drop
          }
        }
        break;
      }
      if (done || e.pos.y < 0) { // pos.y < 0: void failsafe, gone silently
        if (done && toDrop && this.drops) {
          this.drops.spawn(e.block, e.pos.x, e.pos.y + 0.5, e.pos.z);
        }
        this.list.splice(i, 1);
      }
    }
  }
}
