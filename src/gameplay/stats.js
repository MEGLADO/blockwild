// gameplay/stats.js — player survival stats: health, hunger, breath. DOM-free,
// three-free (node tests). main.js ticks update() each frame with environment
// flags and wires onDamage (HUD flash), onDeath (death screen) and
// player/physics.js onLand (fall damage).
//
// Rules:
// - hunger: sprinting drains 1 per 30s; sprint-jumping 1 per 10 jumps; idle is
//   free (deliberate simplification).
// - regen: hunger >= 18 and hp < 20 -> +1 hp per 4s, each point costs 1 hunger.
// - starve: hunger == 0 -> -1 hp per 4s, floored at hp 1 (never lethal).
// - breath: head in water drains 15s of air, then -2 hp/s drowning. Head out
//   refills at 4x rate.
// - damage(n, cause) sets lastDamageTime; drown/starve ticks are suppressed
//   within a 0.5s invulnerability window after any damage (fall damage calls
//   damage() directly and always applies).
// - hp <= 0 -> dead (main.js shows the death screen; item-drop-on-death is M6).

export const MAX_HP = 20;      // half-hearts
export const MAX_HUNGER = 20;  // drumsticks
export const MAX_BREATH = 15;  // seconds

const SPRINT_DRAIN = 30;       // seconds of sprinting per -1 hunger
const SPRINT_JUMPS = 10;       // sprint-jumps per -1 hunger
const REGEN_EVERY = 4;         // seconds per +1 hp
const STARVE_EVERY = 4;        // seconds per -1 hp
const DROWN_EVERY = 1;         // seconds per -2 hp
const DROWN_HP = 2;
const INVULN = 0.5;            // seconds vs repeated damage sources
const BREATH_REFILL = 4;       // refill rate multiplier out of water

export class PlayerStats {
  constructor() {
    this.hp = MAX_HP;
    this.hunger = MAX_HUNGER;
    this.breath = MAX_BREATH;
    this.dead = false;
    this.causeOfDeath = null; // 'fall' | 'drown' | 'starve' | ...
    this.time = 0;            // internal clock, seconds since creation
    this.lastDamageTime = -Infinity;
    this._sprintTimer = 0;
    this._sprintJumps = 0;
    this._regenTimer = 0;
    this._starveTimer = 0;
    this._drownTimer = 0;
    this.onDamage = null; // callback(n, cause) — HUD damage flash
    this.onDeath = null;  // callback(cause) — death screen
  }

  eat(food) {
    if (this.dead) return;
    this.hunger = Math.min(MAX_HUNGER, this.hunger + food);
  }

  // Called by main.js when the player jumps (physics.jumped); only sprint-
  // jumps cost hunger.
  onJump(sprinting) {
    if (!sprinting || this.dead) return;
    this._sprintJumps++;
    if (this._sprintJumps >= SPRINT_JUMPS) {
      this._sprintJumps = 0;
      this.hunger = Math.max(0, this.hunger - 1);
    }
  }

  // Direct damage: always applies (fall damage uses this path). floor keeps
  // non-lethal sources (starve) from killing. Returns true if it landed.
  damage(n, cause, floor = 0) {
    if (this.dead || n <= 0) return false;
    this.hp = Math.max(floor, this.hp - n);
    this.lastDamageTime = this.time;
    if (this.onDamage) this.onDamage(n, cause);
    if (this.hp <= 0) {
      this.hp = 0;
      this.dead = true;
      this.causeOfDeath = cause;
      if (this.onDeath) this.onDeath(cause);
    }
    return true;
  }

  // Repeated-source damage (drown/starve ticks): suppressed inside the 0.5s
  // invulnerability window that follows any damage.
  _tickDamage(n, cause, floor = 0) {
    if (this.time - this.lastDamageTime < INVULN) return false;
    return this.damage(n, cause, floor);
  }

  // env: {sprinting, headInWater}. dt in seconds.
  update(dt, env = {}) {
    if (this.dead) return;
    this.time += dt;

    // Breath / drowning.
    if (env.headInWater) {
      this.breath = Math.max(0, this.breath - dt);
      if (this.breath <= 0) {
        this._drownTimer += dt;
        while (this._drownTimer >= DROWN_EVERY) {
          this._drownTimer -= DROWN_EVERY;
          this._tickDamage(DROWN_HP, 'drown');
        }
      }
    } else {
      this.breath = Math.min(MAX_BREATH, this.breath + dt * BREATH_REFILL);
      this._drownTimer = 0;
    }

    // Sprint hunger drain.
    if (env.sprinting) {
      this._sprintTimer += dt;
      while (this._sprintTimer >= SPRINT_DRAIN) {
        this._sprintTimer -= SPRINT_DRAIN;
        this.hunger = Math.max(0, this.hunger - 1);
      }
    }

    // Regen: +1 hp per 4s at hunger >= 18, each point costs 1 hunger.
    if (this.hunger >= 18 && this.hp < MAX_HP) {
      this._regenTimer += dt;
      while (this._regenTimer >= REGEN_EVERY && this.hunger >= 18 && this.hp < MAX_HP) {
        this._regenTimer -= REGEN_EVERY;
        this.hp += 1;
        this.hunger -= 1;
      }
    } else {
      this._regenTimer = 0;
    }

    // Starve: -1 hp per 4s down to hp 1 (not death).
    if (this.hunger <= 0 && this.hp > 1) {
      this._starveTimer += dt;
      while (this._starveTimer >= STARVE_EVERY && this.hp > 1) {
        this._starveTimer -= STARVE_EVERY;
        this._tickDamage(1, 'starve', 1);
      }
    } else {
      this._starveTimer = 0;
    }
  }

  // Full restore (death-screen respawn). Hotbar contents are kept; dropping
  // items on death is deferred to M6.
  respawn() {
    this.hp = MAX_HP;
    this.hunger = MAX_HUNGER;
    this.breath = MAX_BREATH;
    this.dead = false;
    this.causeOfDeath = null;
    this.lastDamageTime = -Infinity;
    this._sprintTimer = 0;
    this._sprintJumps = 0;
    this._regenTimer = 0;
    this._starveTimer = 0;
    this._drownTimer = 0;
  }
}
