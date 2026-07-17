// ui/title.js — title screen. Browser-only.
// The game boots into this (main.js): seed input (default 1337), Play starts a
// new world (clears the old save), Continue loads the saved one (enabled only
// when a save exists). DOM lives in index.html.

export class TitleScreen {
  constructor() {
    this.root = document.getElementById('title');
    this.seedInput = document.getElementById('title-seed');
    this.playBtn = document.getElementById('title-play');
    this.continueBtn = document.getElementById('title-continue');
    this.onPlay = null;     // (seed:number) => {}
    this.onContinue = null; // () => {}
    this.playBtn.addEventListener('click', () => {
      const s = parseInt(this.seedInput.value, 10);
      if (this.onPlay) this.onPlay(Number.isFinite(s) ? s : 1337);
    });
    this.continueBtn.addEventListener('click', () => {
      if (this.onContinue) this.onContinue();
    });
  }

  show(hasSave) {
    this.continueBtn.disabled = !hasSave;
    this.root.style.display = 'flex';
  }

  hide() {
    this.root.style.display = 'none';
  }
}
