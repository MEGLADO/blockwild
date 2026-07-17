// gameplay/xp.js — experience points + levels. DOM-free (node tests).
// Sources: ore breaks (blocks.js `xp` field, paid by interaction.js), furnace
// output collection (gameplay/furnace.js), mobs later (M6 hook). Death resets
// XP to 0 — dropping experience orbs on death is M6.
// Curve: points needed for level l -> l+1 is 7 + 2*l (MC-ish). Points may be
// fractional (furnace smelting pays 0.1–0.7 per item).

export class PlayerXP {
  constructor() {
    this.points = 0;
    this.level = 0;
  }

  pointsForNext() { return 7 + 2 * this.level; }

  add(n) {
    if (n <= 0) return 0;
    this.points += n;
    let ups = 0;
    while (this.points >= this.pointsForNext()) {
      this.points -= this.pointsForNext();
      this.level++;
      ups++;
    }
    if (ups > 0 && this.onLevel) this.onLevel(this.level); // M7 level-up sound
    return ups;
  }

  // Progress 0..1 toward the next level (HUD bar).
  progress() { return this.points / this.pointsForNext(); }

  reset() {
    this.points = 0;
    this.level = 0;
  }
}
