// ui/inventory.js — inventory / crafting table / furnace screens. Browser-only.
// One open screen at a time (main.js state machine): E or Esc closes; opening
// releases pointer lock (world input pauses, world ticks continue). Slot
// interactions are MC-style clicks, NOT HTML5 drag: left = pick up / put down
// / merge / swap whole stacks, right = pick up half / place one, shift =
// quick-move. The held stack follows the cursor in #held. Crafting grids are
// transient: contents (and the held stack) return to the inventory on close,
// overflow drops at the player's feet. Slot visuals come from ui/slotview.js.

import { makeSlotCell, SlotRenderer } from './slotview.js';
import { matchRecipe, craftOnce, craftAll } from '../gameplay/crafting.js';
import { getItem } from '../gameplay/items.js';
import { COOK_TIME } from '../gameplay/furnace.js';
import { STACK_CAP } from '../gameplay/inventory.js';

export class Screens {
  constructor({ inventory, furnaces, xp, drops, getPlayerPos }) {
    this.inv = inventory;
    this.furnaces = furnaces;
    this.xp = xp;
    this.drops = drops;
    this.getPlayerPos = getPlayerPos;
    this.onClose = null; // main.js re-locks the pointer

    this.open = null; // null | 'inventory' | 'table' | 'furnace'
    this.held = null; // cursor stack {kind,id,count,dur?}
    this.invGrid = new Array(4).fill(null);   // 2x2, transient
    this.tableGrid = new Array(9).fill(null); // 3x3, transient
    this.furnacePos = null;

    this.renderer = new SlotRenderer();
    this.els = {
      inventory: document.getElementById('screen-inv'),
      table: document.getElementById('screen-table'),
      furnace: document.getElementById('screen-furnace'),
    };
    this.heldEl = document.getElementById('held');
    this.heldCell = makeSlotCell();
    this.heldEl.append(this.heldCell.el);
    this.flameEl = document.getElementById('furn-flamefill');
    this.progEl = document.getElementById('furn-progressfill');

    this.bindings = { inventory: [], table: [], furnace: [] };
    this._build();

    for (const el of Object.values(this.els)) {
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    }
    document.addEventListener('mousemove', (e) => {
      this.heldEl.style.left = `${e.clientX - 20}px`;
      this.heldEl.style.top = `${e.clientY - 20}px`;
    });
  }

  isOpen() { return this.open !== null; }

  _build() {
    const add = (screen, containerId, area, index) => {
      const cell = makeSlotCell();
      cell.el.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this._click(area, index, e.button, e.shiftKey);
        this.render();
      });
      document.getElementById(containerId).append(cell.el);
      this.bindings[screen].push({ cell, area, index });
    };
    for (let i = 0; i < 4; i++) add('inventory', 'inv-grid', 'grid', i);
    add('inventory', 'inv-result', 'result', 0);
    for (let i = 9; i < 36; i++) add('inventory', 'inv-main', 'inv', i);
    for (let i = 0; i < 9; i++) add('inventory', 'inv-hot', 'inv', i);

    for (let i = 0; i < 9; i++) add('table', 'table-grid', 'grid', i);
    add('table', 'table-result', 'result', 0);
    for (let i = 9; i < 36; i++) add('table', 'table-main', 'inv', i);
    for (let i = 0; i < 9; i++) add('table', 'table-hot', 'inv', i);

    add('furnace', 'furn-input', 'furn', 'input');
    add('furnace', 'furn-fuel', 'furn', 'fuel');
    add('furnace', 'furn-output', 'furn', 'output');
    for (let i = 9; i < 36; i++) add('furnace', 'furn-main', 'inv', i);
    for (let i = 0; i < 9; i++) add('furnace', 'furn-hot', 'inv', i);
  }

  openScreen(name, pos = null) {
    if (this.open) this.closeScreen();
    this.open = name;
    this.furnacePos = pos;
    this.els[name].style.display = 'flex';
    document.exitPointerLock();
    this.render();
  }

  closeScreen() {
    if (!this.open) return;
    // Grid contents + held stack return to the inventory; overflow drops.
    for (const grid of [this.invGrid, this.tableGrid]) {
      for (let i = 0; i < grid.length; i++) {
        if (grid[i]) { this._returnOrDrop(grid[i]); grid[i] = null; }
      }
    }
    if (this.held) { this._returnOrDrop(this.held); this.held = null; }
    this.els[this.open].style.display = 'none';
    this.open = null;
    this.furnacePos = null;
    if (this.onClose) this.onClose();
  }

  // --- slot state -----------------------------------------------------------
  _grid() { return this.open === 'table' ? this.tableGrid : this.invGrid; }
  _gridWidth() { return this.open === 'table' ? 3 : 2; }
  _furn() { return this.furnacePos ? this.furnaces.get(...this.furnacePos) : null; }

  _get(area, index) {
    if (area === 'inv') return this.inv.slots[index];
    if (area === 'grid') return this._grid()[index];
    if (area === 'furn') { const f = this._furn(); return f ? f[index] : null; }
    return null;
  }

  _set(area, index, v) {
    if (area === 'inv') this.inv.slots[index] = v;
    else if (area === 'grid') this._grid()[index] = v;
    else if (area === 'furn') { const f = this._furn(); if (f) f[index] = v; }
  }

  _stackable(a, b) {
    return a && b && a.kind === b.kind && a.id === b.id &&
      a.dur === undefined && b.dur === undefined;
  }

  // Add a slot to the inventory, preserving tool durability. Returns leftover.
  _addToInventory(slot) {
    if (slot.dur !== undefined) {
      for (let i = 0; i < this.inv.slots.length; i++) {
        if (!this.inv.slots[i]) { this.inv.slots[i] = slot; return 0; }
      }
      return slot.count;
    }
    return slot.kind === 'block'
      ? this.inv.addBlock(slot.id, slot.count)
      : this.inv.addItem(slot.id, slot.count);
  }

  _returnOrDrop(slot) {
    const left = this._addToInventory(slot);
    if (left > 0) {
      const p = this.getPlayerPos();
      this.drops.spawn({ ...slot, count: left }, p.x, p.y + 0.5, p.z);
    }
  }

  // --- clicks -----------------------------------------------------------------
  _click(area, index, button, shift) {
    if (area === 'result') { this._clickResult(shift); return; }
    if (shift && button === 0) { this._quickMove(area, index); return; }
    if (area === 'furn' && index === 'output') { this._collectOutput(false); return; }
    if (button === 0) this._leftClick(area, index);
    else if (button === 2) this._rightClick(area, index);
  }

  _leftClick(area, index) {
    const s = this._get(area, index);
    if (!this.held && s) {
      this.held = s;
      this._set(area, index, null);
    } else if (this.held && !s) {
      this._set(area, index, this.held);
      this.held = null;
    } else if (this.held && s) {
      if (this._stackable(this.held, s) && s.count < STACK_CAP) {
        const move = Math.min(this.held.count, STACK_CAP - s.count);
        s.count += move;
        this.held.count -= move;
        if (this.held.count <= 0) this.held = null;
      } else {
        this._set(area, index, this.held);
        this.held = s;
      }
    }
  }

  _rightClick(area, index) {
    const s = this._get(area, index);
    if (!this.held && s) {
      if (s.dur !== undefined) { // tools pick up whole
        this.held = s;
        this._set(area, index, null);
      } else {
        const half = Math.ceil(s.count / 2);
        this.held = { kind: s.kind, id: s.id, count: half };
        s.count -= half;
        if (s.count <= 0) this._set(area, index, null);
      }
    } else if (this.held) {
      if (!s) {
        if (this.held.dur !== undefined) {
          this._set(area, index, this.held);
          this.held = null;
        } else {
          this._set(area, index, { kind: this.held.kind, id: this.held.id, count: 1 });
          this.held.count -= 1;
          if (this.held.count <= 0) this.held = null;
        }
      } else if (this._stackable(this.held, s) && s.count < STACK_CAP) {
        s.count += 1;
        this.held.count -= 1;
        if (this.held.count <= 0) this.held = null;
      }
    }
  }

  _quickMove(area, index) {
    const s = this._get(area, index);
    if (!s) return;
    if (area === 'inv') { this.inv.quickMove(index); return; }
    if (area === 'furn' && index === 'output') { this._collectOutput(true); return; }
    const left = this._addToInventory(s);
    this._set(area, index, left > 0 ? { ...s, count: left } : null);
  }

  _clickResult(shift) {
    const grid = this._grid(), w = this._gridWidth();
    if (shift) { craftAll(grid, w, this.inv); return; }
    const m = matchRecipe(grid, w);
    if (!m) return;
    const out = craftOnce(grid, w);
    if (!out) return;
    if (!this.held) {
      this.held = out;
    } else if (this._stackable(this.held, out) && this.held.count + out.count <= STACK_CAP) {
      this.held.count += out.count;
    } else {
      // Cursor can't take it: fall back to the inventory so the craft isn't lost.
      this._addToInventory(out);
    }
  }

  _collectOutput(toInventory) {
    const f = this._furn();
    if (!f || !f.output) return;
    if (toInventory) {
      const taken = this.furnaces.takeOutput(...this.furnacePos, f.output.count);
      const left = this._addToInventory(taken.slot);
      if (left > 0) f.output = { ...taken.slot, count: left }; // put back the rest
      this.xp.add(taken.xp);
      return;
    }
    if (!this.held) {
      const taken = this.furnaces.takeOutput(...this.furnacePos, f.output.count);
      this.held = taken.slot;
      this.xp.add(taken.xp);
    } else if (this._stackable(this.held, f.output) && this.held.count < STACK_CAP) {
      const move = Math.min(f.output.count, STACK_CAP - this.held.count);
      const taken = this.furnaces.takeOutput(...this.furnacePos, move);
      this.held.count += taken.slot.count;
      this.xp.add(taken.xp);
    }
  }

  // --- render -------------------------------------------------------------------
  render() {
    if (!this.open) { this.heldEl.style.display = 'none'; return; }
    for (const b of this.bindings[this.open]) {
      if (b.area === 'result') {
        const m = matchRecipe(this._grid(), this._gridWidth());
        this.renderer.render(b.cell, m ? this._outputSlot(m.output) : null);
      } else {
        this.renderer.render(b.cell, this._get(b.area, b.index));
      }
    }
    if (this.open === 'furnace') {
      const f = this._furn();
      const flame = f && f.burnTotal > 0 ? f.burnLeft / f.burnTotal : 0;
      this.flameEl.style.height = `${(flame * 100).toFixed(0)}%`;
      const prog = f ? 1 - f.cookLeft / COOK_TIME : 0;
      this.progEl.style.width = `${(prog * 100).toFixed(0)}%`;
    }
    this.heldEl.style.display = this.held ? 'block' : 'none';
    this.renderer.render(this.heldCell, this.held);
  }

  _outputSlot(output) {
    const key = output.key;
    const id = key.slice(key.indexOf(':') + 1);
    const kind = key.startsWith('block:') ? 'block' : 'item';
    const slot = { kind, id: kind === 'block' ? Number(id) : id, count: output.n };
    const def = slot.kind === 'item' ? getItem(slot.id) : null;
    if (def && def.tool) slot.dur = def.durability;
    return slot;
  }
}
