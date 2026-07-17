// ui/slotview.js — shared slot-cell rendering for the hotbar HUD and the
// M5 screens (inventory/crafting/furnace). Browser-only.
// A cell is {el, icon, dur, count, tileFor, durFor}; renderSlot draws the
// slot's atlas tile (block side or item sprite), a count badge (>1 only) and
// a durability bar for tools (green -> red). Icons are cached per tile name.

import { BLOCKS } from '../world/blocks.js';
import { getItem } from '../gameplay/items.js';
import { tileCanvas } from '../render/atlas.js';

export function slotTileName(slot) {
  return slot.kind === 'block' ? BLOCKS[slot.id].tex.side : getItem(slot.id).tile;
}

export function makeSlotCell() {
  const el = document.createElement('div');
  el.className = 'slot';
  const icon = document.createElement('canvas');
  icon.width = icon.height = 16;
  const dur = document.createElement('div');
  dur.className = 'dur';
  dur.style.display = 'none';
  const count = document.createElement('span');
  count.className = 'count';
  el.append(icon, dur, count);
  return { el, icon, dur, count, tileFor: undefined, durFor: -1 };
}

export class SlotRenderer {
  constructor() {
    this.tileCache = new Map(); // tile name -> canvas
  }

  _tile(name) {
    let c = this.tileCache.get(name);
    if (!c) { c = tileCanvas(name); this.tileCache.set(name, c); }
    return c;
  }

  render(cell, slot) {
    const name = slot ? slotTileName(slot) : null;
    if (name !== cell.tileFor) {
      cell.tileFor = name;
      const g = cell.icon.getContext('2d');
      g.clearRect(0, 0, 16, 16);
      if (name) g.drawImage(this._tile(name), 0, 0);
    }
    cell.count.textContent = slot && slot.count > 1 ? slot.count : '';
    const def = slot && slot.kind === 'item' ? getItem(slot.id) : null;
    if (def && def.tool) {
      const frac = Math.max(0, slot.dur / def.durability);
      if (frac !== cell.durFor) {
        cell.durFor = frac;
        cell.dur.style.display = '';
        cell.dur.style.width = `${(frac * 100).toFixed(0)}%`;
        cell.dur.style.background = `hsl(${(frac * 120).toFixed(0)}, 85%, 45%)`;
      }
    } else if (cell.durFor !== -1) {
      cell.durFor = -1;
      cell.dur.style.display = 'none';
    }
  }
}
