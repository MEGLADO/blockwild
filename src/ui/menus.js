// ui/menus.js — pause menu. Browser-only.
// Opened when pointer lock is released during play (Esc). Resume re-locks.
// Settings are live: render distance (2-10), volume, mute, peaceful mode —
// main.js applies them through onChange(state). Save & Quit persists and
// returns to the title screen.

export class PauseMenu {
  constructor() {
    this.root = document.getElementById('pause');
    this.rdEl = document.getElementById('pause-rd');
    this.rdLabel = document.getElementById('pause-rd-label');
    this.volumeEl = document.getElementById('pause-volume');
    this.muteEl = document.getElementById('pause-mute');
    this.peacefulEl = document.getElementById('pause-peaceful');
    this.onResume = null;
    this.onChange = null;   // ({renderDistance, volume, muted, peaceful}) => {}
    this.onSaveQuit = null;

    document.getElementById('pause-resume').addEventListener('click', () => {
      if (this.onResume) this.onResume();
    });
    document.getElementById('pause-savequit').addEventListener('click', () => {
      if (this.onSaveQuit) this.onSaveQuit();
    });
    const changed = () => {
      this.rdLabel.textContent = this.rdEl.value;
      if (this.onChange) this.onChange(this.state());
    };
    for (const el of [this.rdEl, this.volumeEl, this.muteEl, this.peacefulEl]) {
      el.addEventListener('input', changed);
    }
  }

  state() {
    return {
      renderDistance: Number(this.rdEl.value),
      volume: Number(this.volumeEl.value),
      muted: this.muteEl.checked,
      peaceful: this.peacefulEl.checked,
    };
  }

  show(s) {
    this.rdEl.value = s.renderDistance;
    this.rdLabel.textContent = s.renderDistance;
    this.volumeEl.value = s.volume;
    this.muteEl.checked = s.muted;
    this.peacefulEl.checked = s.peaceful;
    this.root.style.display = 'flex';
  }

  hide() {
    this.root.style.display = 'none';
  }

  isOpen() {
    return this.root.style.display === 'flex';
  }
}
