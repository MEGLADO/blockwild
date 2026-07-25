// gameplay/furnace.js — furnace block entities + smelting. DOM-free (node tests).
// FurnaceManager is created/destroyed from world.setBlock's onBlockChanged hook
// (wired in main.js): placing a furnace block registers it, breaking it spills
// its contents as drops (the block itself drops via the normal drop rule).
// Ticked once per frame from main.js; furnace counts are small so no budget.
//
// Smelting table keys are content keys ('block:14' etc. — items.js slotKey).
// oak_log smelts into the coal item (charcoal behavior, reuse — simplification).
// Fuel burns only while there is work; an interrupted cook loses progress
// (simplification). XP accumulates per smelt and is paid out when the player
// takes output (takeOutput). No orientation state on the block (M7 polish).

import { BLOCK } from '../world/blocks.js';
import { cellKey } from '../core/keys.js';
import { slotKey, parseKey, getItem } from './items.js';
import { STACK_CAP } from './inventory.js';

export const COOK_TIME = 10; // seconds per item

export const SMELT = {
  'block:14': { out: 'item:iron_ingot', xp: 0.7 },
  'block:15': { out: 'item:gold_ingot', xp: 0.7 },
  'block:4': { out: 'block:3', xp: 0.1 },   // cobblestone -> stone
  'block:5': { out: 'block:18', xp: 0.1 },  // sand -> glass
  'block:13': { out: 'item:coal', xp: 0.1 },
  'block:10': { out: 'item:coal', xp: 0.15 }, // log -> charcoal (coal item)
  // M6 meat.
  'item:raw_porkchop': { out: 'item:cooked_porkchop', xp: 0.35 },
  'item:raw_beef': { out: 'item:cooked_beef', xp: 0.35 },
  'item:raw_chicken': { out: 'item:cooked_chicken', xp: 0.35 },
};

export const FUEL = {
  'item:coal': 80,
  'block:10': 15, // oak_log
  'block:17': 15, // oak_planks
  'item:stick': 5,
};

// Any tool burns 10s regardless of tier.
export function fuelSeconds(slot) {
  if (!slot) return 0;
  const k = slotKey(slot);
  if (FUEL[k]) return FUEL[k];
  if (slot.kind === 'item') {
    const it = getItem(slot.id);
    if (it && it.tool) return 10;
  }
  return 0;
}

function newFurnace() {
  return { input: null, fuel: null, output: null, burnLeft: 0, burnTotal: 0, cookLeft: COOK_TIME, xp: 0 };
}

export class FurnaceManager {
  constructor(world, drops) {
    this.world = world;
    this.drops = drops; // may be null in tests
    this.furnaces = new Map(); // "x,y,z" -> furnace state
  }

  get(x, y, z) { return this.furnaces.get(cellKey(x, y, z)) || null; }

  onBlockChanged(x, y, z, prev, next) {
    const k = cellKey(x, y, z);
    if (next === BLOCK.FURNACE && !this.furnaces.has(k)) {
      this.furnaces.set(k, newFurnace());
    } else if (prev === BLOCK.FURNACE && next !== BLOCK.FURNACE) {
      const f = this.furnaces.get(k);
      if (!f) return;
      for (const s of [f.input, f.fuel, f.output]) {
        if (s && this.drops) this.drops.spawn(s, x + 0.5, y + 0.5, z + 0.5);
      }
      this.furnaces.delete(k);
    }
  }

  // The smelt recipe for the current input, or null when there's no work
  // (input not smeltable, or output full/mismatched).
  _recipe(f) {
    if (!f.input) return null;
    const sm = SMELT[slotKey(f.input)];
    if (!sm) return null;
    if (f.output && (slotKey(f.output) !== sm.out || f.output.count >= STACK_CAP)) return null;
    return sm;
  }

  update(dt) {
    for (const f of this.furnaces.values()) {
      const sm = this._recipe(f);
      if (sm) {
        if (f.burnLeft <= 0) {
          const secs = fuelSeconds(f.fuel);
          if (secs > 0) {
            f.burnLeft = secs;
            f.burnTotal = secs;
            f.fuel.count -= 1;
            if (f.fuel.count <= 0) f.fuel = null;
          }
        }
        if (f.burnLeft > 0) {
          f.cookLeft -= dt;
          if (f.cookLeft <= 1e-9) { // epsilon: float drift over many dt slices
            f.cookLeft = COOK_TIME;
            f.input.count -= 1;
            if (f.input.count <= 0) f.input = null;
            const out = parseKey(sm.out);
            if (f.output) f.output.count += 1;
            else f.output = { kind: out.kind, id: out.id, count: 1 };
            f.xp += sm.xp;
          }
        } else {
          f.cookLeft = COOK_TIME; // no fuel: progress lost (simplification)
        }
      } else {
        f.cookLeft = COOK_TIME;
      }
      if (f.burnLeft > 0) f.burnLeft = Math.max(0, f.burnLeft - dt); // lit fuel always burns down
    }
  }

  // Take up to n from the output slot; pays out (and zeroes) the accumulated
  // XP. Returns {slot, xp} or null.
  takeOutput(x, y, z, n = STACK_CAP) {
    const f = this.get(x, y, z);
    if (!f || !f.output) return null;
    const take = Math.min(n, f.output.count);
    const slot = { ...f.output, count: take };
    f.output.count -= take;
    if (f.output.count <= 0) f.output = null;
    const xp = f.xp;
    f.xp = 0;
    return { slot, xp };
  }
}
