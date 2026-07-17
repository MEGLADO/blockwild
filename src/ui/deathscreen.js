// ui/deathscreen.js — "You died" overlay. Browser-only.
// main.js shows it on stats.onDeath (pointer unlocks), hides it on Respawn
// (stats.respawn + teleport + pointer re-lock).

const CAUSES = {
  fall: 'fell from a high place',
  drown: 'drowned',
  starve: 'starved',
  poison: 'ate something rotten',
  explosion: 'blew up',
  shambler: 'was slain by a shambler',
  bowman: 'was shot by a bowman',
  crawler: 'was slain by a crawler',
};

export class DeathScreen {
  constructor() {
    this.root = document.getElementById('death');
    this.causeEl = document.getElementById('death-cause');
    this.onRespawn = null;
    document.getElementById('death-respawn').addEventListener('click', () => {
      if (this.onRespawn) this.onRespawn();
    });
  }

  show(cause) {
    this.causeEl.textContent = CAUSES[cause] || cause || '';
    this.root.style.display = 'flex';
  }

  hide() {
    this.root.style.display = 'none';
  }
}
