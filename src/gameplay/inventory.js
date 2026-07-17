// gameplay/inventory.js — 36-slot player inventory. DOM-free (node tests).
// Slots 0..8 are the hotbar (selection API unchanged from M4 hotbar.js),
// 9..35 the main grid. Slot shape: {kind:'block'|'item', id, count, dur?} —
// block slots stack to STACK_CAP, tools are count 1 + dur. Pick-ups stack into
// existing slots first, then empty slots hotbar-first. ui/hud.js renders 0..8,
// ui/inventory.js renders everything; gameplay/hotbar.js re-exports this as
// Hotbar for M4 call sites.

import { BLOCK } from '../world/blocks.js';
import { getItem } from './items.js';

export const HOTBAR_SIZE = 9;
export const SLOT_COUNT = 36;
export const STACK_CAP = 64;

function toolSlot(id) {
  return { kind: 'item', id, count: 1, dur: getItem(id).durability };
}

export class Inventory {
  constructor() {
    this.slots = new Array(SLOT_COUNT).fill(null);
    // M4 starting set: wooden tools + building blocks on the hotbar.
    this.slots[0] = toolSlot('wooden_pickaxe');
    this.slots[1] = toolSlot('wooden_axe');
    this.slots[2] = toolSlot('wooden_shovel');
    this.slots[3] = toolSlot('wooden_sword');
    this.slots[4] = { kind: 'block', id: BLOCK.TORCH, count: 64 };
    this.slots[5] = { kind: 'block', id: BLOCK.COBBLESTONE, count: 64 };
    this.slots[6] = { kind: 'block', id: BLOCK.OAK_PLANKS, count: 64 };
    this.slots[7] = { kind: 'block', id: BLOCK.GLASS, count: 64 };
    this.slots[8] = { kind: 'block', id: BLOCK.DIRT, count: 64 };
    this.selection = 0;
  }

  // --- hotbar API (0..8) ------------------------------------------------------
  selected() { return this.slots[this.selection]; }

  select(i) {
    if (Number.isInteger(i) && i >= 0 && i < HOTBAR_SIZE) this.selection = i;
  }

  // Mouse wheel: wraps around both ends of the hotbar.
  cycle(d) {
    this.selection = ((this.selection + d) % HOTBAR_SIZE + HOTBAR_SIZE) % HOTBAR_SIZE;
  }

  // Decrement the selected hotbar slot; empties to null at 0.
  removeSelected(n = 1) {
    const s = this.selected();
    if (!s) return 0;
    const removed = Math.min(s.count, n);
    s.count -= removed;
    if (s.count <= 0) this.slots[this.selection] = null;
    return removed;
  }

  // Any block broken while holding a tool costs 1 durability (matching type or
  // not). At 0 the tool breaks and the slot empties (no break sound yet — M7).
  damageSelectedTool() {
    const s = this.selected();
    if (!s || s.kind !== 'item') return false;
    const def = getItem(s.id);
    if (!def || !def.tool) return false;
    s.dur -= 1;
    if (s.dur <= 0) {
      this.slots[this.selection] = null;
      return true;
    }
    return false;
  }

  // --- pick-ups ----------------------------------------------------------------
  // Stack onto same-id slots anywhere first, then empty slots hotbar-first.
  // Returns the leftover.
  _add(kind, id, n) {
    let left = n;
    for (const s of this.slots) {
      if (left <= 0) break;
      if (s && s.kind === kind && s.id === id && s.dur === undefined && s.count < STACK_CAP) {
        const add = Math.min(STACK_CAP - s.count, left);
        s.count += add;
        left -= add;
      }
    }
    for (let i = 0; i < this.slots.length && left > 0; i++) {
      if (!this.slots[i]) {
        const add = Math.min(STACK_CAP, left);
        this.slots[i] = { kind, id, count: add };
        left -= add;
      }
    }
    return left;
  }

  addBlock(id, n = 1) { return this._add('block', id, n); }

  // Tools go one per empty slot (never stack, always full durability); other
  // items (food, materials) stack like blocks. Returns the leftover.
  addItem(id, n = 1) {
    const def = getItem(id);
    if (!def) return n;
    if (def.tool) {
      let left = n;
      for (let i = 0; i < this.slots.length && left > 0; i++) {
        if (!this.slots[i]) { this.slots[i] = toolSlot(id); left--; }
      }
      return left;
    }
    return this._add('item', id, n);
  }

  // --- UI slot ops (pure, index-based) ------------------------------------------
  swap(i, j) {
    const t = this.slots[i];
    this.slots[i] = this.slots[j];
    this.slots[j] = t;
  }

  // Move half of slot i (rounded up) into an EMPTY slot j. Tools (dur) move whole.
  splitTo(i, j) {
    const s = this.slots[i];
    if (!s || this.slots[j]) return 0;
    if (s.dur !== undefined) { this.swap(i, j); return 1; }
    const half = Math.ceil(s.count / 2);
    this.slots[j] = { kind: s.kind, id: s.id, count: half };
    s.count -= half;
    if (s.count <= 0) this.slots[i] = null;
    return half;
  }

  // Move a single unit from slot i onto slot j (empty or same stackable id).
  placeOne(i, j) {
    const s = this.slots[i];
    if (!s) return false;
    const d = this.slots[j];
    if (s.dur !== undefined) { // tools move whole, only into an empty slot
      if (d) return false;
      this.swap(i, j);
      return true;
    }
    if (d && (d.kind !== s.kind || d.id !== s.id || d.dur !== undefined || d.count >= STACK_CAP)) return false;
    if (d) d.count += 1;
    else this.slots[j] = { kind: s.kind, id: s.id, count: 1 };
    s.count -= 1;
    if (s.count <= 0) this.slots[i] = null;
    return true;
  }

  // Shift-click: move the whole stack into `range` ([start, end] inclusive;
  // defaults to hotbar<->main), stacking first, then empties. Returns the
  // amount moved.
  quickMove(i, range = null) {
    const [r0, r1] = range || (i < HOTBAR_SIZE ? [HOTBAR_SIZE, SLOT_COUNT - 1] : [0, HOTBAR_SIZE - 1]);
    const s = this.slots[i];
    if (!s) return 0;
    if (s.dur !== undefined) { // tools: first empty slot in range
      for (let j = r0; j <= r1; j++) {
        if (!this.slots[j]) { this.swap(i, j); return 1; }
      }
      return 0;
    }
    let moved = 0;
    for (let j = r0; j <= r1 && s.count > 0; j++) {
      const d = this.slots[j];
      if (d && d.kind === s.kind && d.id === s.id && d.dur === undefined && d.count < STACK_CAP) {
        const add = Math.min(STACK_CAP - d.count, s.count);
        d.count += add; s.count -= add; moved += add;
      }
    }
    for (let j = r0; j <= r1 && s.count > 0; j++) {
      if (!this.slots[j]) {
        const add = Math.min(STACK_CAP, s.count);
        this.slots[j] = { kind: s.kind, id: s.id, count: add };
        s.count -= add; moved += add;
      }
    }
    if (s.count <= 0) this.slots[i] = null;
    return moved;
  }
}
