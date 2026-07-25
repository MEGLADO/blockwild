// ui/hud.js — crosshair + hotbar + vitals + XP DOM overlay. Browser-only.
// Hotbar slots render inventory slots 0..8 via ui/slotview.js (shared with the
// M5 screens). Vitals above the hotbar: 10 hearts (full/half from hp 0..20),
// 10 drumsticks (from hunger), and a bubble row (one per 1.5s of breath) shown
// only while the head is submerged. The damage flash is a fullscreen red
// radial gradient that spikes on stats.onDamage and fades over 0.4s.
// M5: green XP bar with level number between vitals and hotbar.

import { makeSlotCell, SlotRenderer } from './slotview.js';
import { clamp } from '../core/math.js';

// 7x6 pixel icons, drawn into 90x9 canvases (10 icons at 9px pitch).
const HEART = [
  '.XX.XX.',
  'XXXXXXX',
  'XXXXXXX',
  '.XXXXX.',
  '..XXX..',
  '...X...',
];
const STICK = [ // M = meat (brown), B = bone (pale)
  '.....BB',
  '....BB.',
  '..MM.B.',
  '.MMMM..',
  'MMMM...',
  '.MM....',
];
const BUBBLE = [
  '..BBB..',
  '.BBBBB.',
  'BBBBBBB',
  'BBBBBBB',
  '.BBBBB.',
  '..BBB..',
];

export class HUD {
  constructor(hotbar, stats, xp) {
    this.hotbar = hotbar; // Inventory; only slots 0..8 are shown here
    this.stats = stats;
    this.xp = xp;
    this.submerged = false; // main.js feeds physics.headInWater
    this.slotRenderer = new SlotRenderer();
    this.cells = [];
    this._flash = 0;
    this._vitalsKey = ''; // last drawn hp/hunger/breath state
    this._xpKey = '';

    const root = document.getElementById('hotbar');
    for (let i = 0; i < 9; i++) {
      const cell = makeSlotCell();
      root.append(cell.el);
      this.cells.push(cell);
    }

    this.heartsCtx = document.getElementById('hearts').getContext('2d');
    this.hungerCtx = document.getElementById('hunger').getContext('2d');
    this.bubblesEl = document.getElementById('bubbles');
    this.bubblesCtx = this.bubblesEl.getContext('2d');
    this.flashEl = document.getElementById('flash');
    this.xpFillEl = document.getElementById('xpfill');
    this.xpLevelEl = document.getElementById('xplevel');
  }

  notifyDamage() { this._flash = 1; }

  refresh(dt = 0) {
    const slots = this.hotbar.slots;
    for (let i = 0; i < this.cells.length; i++) {
      const c = this.cells[i];
      c.el.classList.toggle('sel', i === this.hotbar.selection);
      this.slotRenderer.render(c, slots[i]);
    }

    this._refreshVitals();
    this._refreshXP();

    this._flash = Math.max(0, this._flash - dt / 0.4);
    this.flashEl.style.opacity = (this._flash * 0.45).toFixed(3);
  }

  _refreshXP() {
    const key = `${this.xp.level}|${this.xp.points.toFixed(2)}`;
    if (key === this._xpKey) return;
    this._xpKey = key;
    this.xpFillEl.style.width = `${(this.xp.progress() * 100).toFixed(1)}%`;
    this.xpLevelEl.textContent = this.xp.level > 0 ? this.xp.level : '';
  }

  _refreshVitals() {
    const st = this.stats;
    const bubbles = Math.ceil(st.breath / 1.5);
    const key = `${st.hp}|${st.hunger}|${bubbles}|${this.submerged}`;
    if (key === this._vitalsKey) return;
    this._vitalsKey = key;

    const gh = this.heartsCtx;
    gh.clearRect(0, 0, 90, 9);
    for (let i = 0; i < 10; i++) {
      const fill = clamp(st.hp - i * 2, 0, 2); // 0 empty, 1 half, 2 full
      for (let y = 0; y < 6; y++) {
        for (let x = 0; x < 7; x++) {
          if (HEART[y][x] !== 'X') continue;
          gh.fillStyle = fill === 2 || (fill === 1 && x <= 3) ? '#e03131' : '#3a0d0d';
          gh.fillRect(i * 9 + x + 1, y + 1, 1, 1);
        }
      }
    }

    const gf = this.hungerCtx;
    gf.clearRect(0, 0, 90, 9);
    for (let i = 0; i < 10; i++) { // icon 0 is rightmost; drains right-to-left
      const fill = clamp(st.hunger - i * 2, 0, 2);
      const x0 = 90 - (i + 1) * 9 + 1;
      for (let y = 0; y < 6; y++) {
        for (let x = 0; x < 7; x++) {
          const ch = STICK[y][x];
          if (ch === '.') continue;
          gf.fillStyle = fill === 2 || (fill === 1 && x <= 3)
            ? (ch === 'M' ? '#a5622d' : '#e8e0d0')
            : '#2e2e2e';
          gf.fillRect(x0 + x, y + 1, 1, 1);
        }
      }
    }

    this.bubblesEl.style.visibility = this.submerged ? 'visible' : 'hidden';
    if (this.submerged) {
      const gb = this.bubblesCtx;
      gb.clearRect(0, 0, 90, 9);
      for (let i = 0; i < Math.min(10, bubbles); i++) {
        const x0 = 90 - (i + 1) * 9 + 1;
        for (let y = 0; y < 6; y++) {
          for (let x = 0; x < 7; x++) {
            if (BUBBLE[y][x] !== 'B') continue;
            gb.fillStyle = '#5a8ff0';
            gb.fillRect(x0 + x, y + 1, 1, 1);
          }
        }
      }
    }
  }
}
