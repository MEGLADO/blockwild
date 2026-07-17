// ui/debug.js — F3 debug overlay. Browser-only.
// Wraps the #stats element: hidden by default, F3 toggles. main.js feeds it a
// formatted string every 0.5s while visible (fps, xyz, chunk, biome, light,
// time, mobs, tris/calls, seed).

export class DebugOverlay {
  constructor() {
    this.el = document.getElementById('stats');
    this.visible = false;
    this.el.style.display = 'none';
  }

  toggle() {
    this.visible = !this.visible;
    this.el.style.display = this.visible ? '' : 'none';
  }

  set(text) {
    if (this.visible) this.el.textContent = text;
  }
}
