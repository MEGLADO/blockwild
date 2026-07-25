// ui/toast.js — transient error/status banner. Browser-only.
// main.js registers show() as the core/errors.js sink so failures that used to
// be console-only (save failures, audio, chunk errors) reach the player.
// DOM lives in index.html (#toast).

const DEFAULT_MS = 5000;

export class Toast {
  constructor() {
    this.el = document.getElementById('toast');
    this._timer = 0;
  }

  show(message, ms = DEFAULT_MS) {
    if (!this.el) return;
    this.el.textContent = message;
    this.el.style.display = 'block';
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.hide(), ms);
  }

  hide() {
    if (this.el) this.el.style.display = 'none';
  }
}
