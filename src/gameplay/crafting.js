// gameplay/crafting.js — shaped + shapeless recipes. DOM-free (node tests).
// Ingredients are content keys ('block:17' / 'item:stick', see items.js).
// Shaped patterns are normalized by trimming empty rows/cols, so a recipe
// matches anywhere in the grid; mirroring does NOT match (deliberate, MC-like).
// matchRecipe(grid, width) previews without consuming; craftOnce consumes 1 of
// each ingredient and returns the output slot; craftAll loops into an
// inventory until ingredients run out or the output can't fit.

import { slotKey, parseKey, getItem } from './items.js';
import { STACK_CAP } from './inventory.js';

function shaped(rows, map, key, n) {
  return { type: 'shaped', rows, map, out: { key, n } };
}
function shapeless(keys, key, n) {
  return { type: 'shapeless', keys: keys.slice().sort(), out: { key, n } };
}

const PLANKS = 'block:17', COBBLE = 'block:4', LOG = 'block:10', STICK = 'item:stick';
const COAL = 'item:coal', IRON = 'item:iron_ingot', DIAMOND = 'item:diamond';

const RECIPES = [
  shapeless([LOG], PLANKS, 4),
  shaped(['P', 'P'], { P: PLANKS }, STICK, 4),
  shaped(['C', 'S'], { C: COAL, S: STICK }, 'block:19', 4), // torch
  shaped(['PP', 'PP'], { P: PLANKS }, 'block:27', 1),       // crafting_table
  shaped(['CCC', 'C C', 'CCC'], { C: COBBLE }, 'block:28', 1), // furnace
];

// Tool recipes in 4 tiers (classic MC shapes).
const TOOL_SHAPES = {
  pickaxe: ['MMM', ' S ', ' S '],
  axe: ['MM', 'MS', ' S'],
  shovel: ['M', 'S', 'S'],
  sword: ['M', 'M', 'S'],
};
const TOOL_MATERIALS = [
  [PLANKS, 'wooden'], [COBBLE, 'stone'], [IRON, 'iron'], [DIAMOND, 'diamond'],
];
for (const [mat, material] of TOOL_MATERIALS) {
  for (const [kind, rows] of Object.entries(TOOL_SHAPES)) {
    RECIPES.push(shaped(rows, { M: mat, S: STICK }, `item:${material}_${kind}`, 1));
  }
}

export const RECIPE_COUNT = RECIPES.length;

// Trim empty rows/cols off the grid's key matrix -> [[key|null], ...].
function trimmed(grid, width) {
  const h = grid.length / width;
  let r0 = h, r1 = -1, c0 = width, c1 = -1;
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < width; c++) {
      if (grid[r * width + c]) {
        if (r < r0) r0 = r;
        if (r > r1) r1 = r;
        if (c < c0) c0 = c;
        if (c > c1) c1 = c;
      }
    }
  }
  if (r1 < 0) return null; // empty grid
  const rows = [];
  for (let r = r0; r <= r1; r++) {
    const row = [];
    for (let c = c0; c <= c1; c++) row.push(slotKey(grid[r * width + c]));
    rows.push(row);
  }
  return { rows, cells: cellsInBounds(grid, width, r0, r1, c0, c1) };
}

function cellsInBounds(grid, width, r0, r1, c0, c1) {
  const cells = [];
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      if (grid[r * width + c]) cells.push(r * width + c);
    }
  }
  return cells;
}

// grid = array of slot-like {kind,id,count}|null, width 2 (inventory) or 3
// (crafting table). Returns {output: {key, n}, cells: [grid indices to
// consume 1 each]} or null. Does not mutate.
export function matchRecipe(grid, width) {
  const t = trimmed(grid, width);
  if (!t) return null;
  const rows = t.rows;
  for (const r of RECIPES) {
    if (r.type === 'shaped') {
      if (rows.length !== r.rows.length) continue;
      let ok = rows[0].length === r.rows[0].length;
      for (let y = 0; ok && y < rows.length; y++) {
        for (let x = 0; x < rows[0].length; x++) {
          const ch = r.rows[y][x];
          const want = ch === ' ' ? null : r.map[ch];
          if (rows[y][x] !== want) { ok = false; break; }
        }
      }
      if (ok) return { output: r.out, cells: t.cells };
    } else {
      const keys = t.cells.map((i) => slotKey(grid[i])).sort();
      if (keys.length === r.keys.length && keys.every((k, i) => k === r.keys[i])) {
        return { output: r.out, cells: t.cells };
      }
    }
  }
  return null;
}

// Consume 1 of each matched ingredient; return the output slot
// {kind, id, count, dur?} or null. Mutates the grid.
export function craftOnce(grid, width) {
  const m = matchRecipe(grid, width);
  if (!m) return null;
  for (const i of m.cells) {
    const s = grid[i];
    s.count -= 1;
    if (s.count <= 0) grid[i] = null;
  }
  const out = parseKey(m.output.key);
  const slot = { kind: out.kind, id: out.id, count: m.output.n };
  const def = out.kind === 'item' ? getItem(out.id) : null;
  if (def && def.tool) slot.dur = def.durability;
  return slot;
}

// Free space for `key` in the inventory: stack room for stackables, empty
// slots for tools (one slot per tool).
function freeSpaceFor(inv, key) {
  const p = parseKey(key);
  const stackable = !(p.kind === 'item' && getItem(p.id).tool);
  let free = 0;
  for (const s of inv.slots) {
    if (!s) free += STACK_CAP;
    else if (stackable && s.kind === p.kind && s.id === p.id && s.dur === undefined) {
      free += STACK_CAP - s.count;
    }
  }
  return free;
}

// Loop craftOnce into the inventory until the ingredients run out or the
// output can't fit. Returns the number of crafts performed.
export function craftAll(grid, width, inv) {
  let crafted = 0;
  for (;;) {
    const m = matchRecipe(grid, width);
    if (!m) break;
    if (freeSpaceFor(inv, m.output.key) < m.output.n) break;
    const out = craftOnce(grid, width);
    if (!out) break;
    const left = out.kind === 'block' ? inv.addBlock(out.id, out.count) : inv.addItem(out.id, out.count);
    if (left > 0) break; // shouldn't happen (freeSpaceFor checked), but stop safely
    crafted++;
  }
  return crafted;
}
