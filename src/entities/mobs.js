// entities/mobs.js — mob type table, Mob state, MobManager. DOM-free, three-free.
// Original placeholder names (user-facing text never says zombie/creeper etc.).
// Hostile: shambler/bowman (burn in daylight), crawler (neutral unprovoked in
// day), blaster (fuse + explosion). Passive: pig/cow/chicken/sheep (flee when
// hit). Movement physics runs per frame through entities/body.js; AI decisions
// run at 10Hz (entities/ai.js); spawning lives in entities/spawner.js.
// drops: [{key, n:[min,max], chance}] rolled with the manager's rng on death;
// XP goes straight to gameplay/xp.js. Blasters that explode leave no loot.

import { moveBody } from './body.js';
import { tickAI } from './ai.js';
import { Spawner } from './spawner.js';
import { Projectiles, explode, explosionDamage } from './projectiles.js';
import { parseKey } from '../gameplay/items.js';

const GRAVITY = 28;
const TERMINAL = -60;
const MAX_MOBS = 25;      // perf cap
const AI_INTERVAL = 0.1;  // 10 Hz
const FUSE_TIME = 1.5;    // blaster fuse seconds
const FUSE_RANGE = 2.5;   // fuse starts inside this
const FUSE_CANCEL = 5;    // ...and cancels beyond this
const BURN_DPS = 2;       // daylight burn damage per second

export const MOB_TYPES = {
  shambler: {
    w: 0.6, h: 1.95, hp: 20, speed: 2.0, damage: 3, aggroRange: 16, attackRange: 2.1,
    drops: [{ key: 'item:rotten_flesh', n: [0, 2], chance: 1 }], xp: 5, hostile: true, burns: true,
  },
  bowman: {
    w: 0.6, h: 1.95, hp: 15, speed: 2.2, damage: 3, aggroRange: 16, attackRange: 12,
    drops: [{ key: 'item:bone', n: [0, 2], chance: 1 }], xp: 5, hostile: true, burns: true, ranged: true,
  },
  crawler: {
    w: 1.4, h: 0.9, hp: 16, speed: 3.4, damage: 2, aggroRange: 16, attackRange: 2.4,
    drops: [{ key: 'item:string', n: [0, 2], chance: 1 }], xp: 5, hostile: true, neutral: true, jumpsHigh: true,
  },
  blaster: {
    w: 0.6, h: 1.7, hp: 20, speed: 2.4, damage: 0, aggroRange: 16, attackRange: 2.5,
    drops: [{ key: 'item:blast_powder', n: [0, 2], chance: 1 }], xp: 5, hostile: true, explodes: true,
  },
  pig: {
    w: 0.9, h: 0.9, hp: 10, speed: 1.6, damage: 0, aggroRange: 0, attackRange: 0,
    drops: [{ key: 'item:raw_porkchop', n: [1, 2], chance: 1 }], xp: 2, hostile: false,
  },
  cow: {
    w: 0.9, h: 1.4, hp: 10, speed: 1.5, damage: 0, aggroRange: 0, attackRange: 0,
    drops: [{ key: 'item:raw_beef', n: [1, 2], chance: 1 }], xp: 2, hostile: false,
  },
  chicken: {
    w: 0.4, h: 0.7, hp: 8, speed: 1.8, damage: 0, aggroRange: 0, attackRange: 0,
    drops: [{ key: 'item:raw_chicken', n: [1, 1], chance: 1 }, { key: 'item:feather', n: [0, 2], chance: 1 }], xp: 2, hostile: false,
  },
  sheep: {
    w: 0.9, h: 1.3, hp: 10, speed: 1.4, damage: 0, aggroRange: 0, attackRange: 0,
    drops: [{ key: 'item:wool', n: [1, 1], chance: 1 }], xp: 2, hostile: false,
  },
};

let NEXT_ID = 1;

export class Mob {
  constructor(type, x, y, z) {
    this.id = NEXT_ID++;
    this.type = type;
    this.def = MOB_TYPES[type];
    this.pos = { x, y, z };
    this.vel = { x: 0, y: 0, z: 0 };
    this.yaw = 0;
    this.hp = this.def.hp;
    this.state = 'idle'; // idle|wander|chase|flee (renderer hints)
    this.age = 0;
    this.moveTarget = null;  // {x, z, speed} set by the AI tick
    this.wanderTime = 0;
    this.stuckFlag = false;
    this.attackCd = 0;
    this.shootCd = 0;
    this.fuse = -1;          // blaster: <0 idle, >=0 counting down
    this.provoked = false;   // crawler day-neutrality
    this.fleeTime = 0;
    this.fleeFrom = null;
    this.hitFlash = 0;       // renderer red tint timer
    this.burnTimer = 0;
    this.onGround = false;
    this.dead = false;
    this.noLoot = false;     // blaster explosion suicide leaves nothing
    this.deathTime = 0;
    this._progTimer = 0;     // stuck detection bookkeeping
    this._progRef = { x, z };
  }
}

export class MobManager {
  constructor(world, rng = Math.random) {
    this.world = world;
    this.rng = rng;
    this.list = [];
    this.spawner = new Spawner(world, rng);
    this.projectiles = new Projectiles(world);
    this.drops = null;          // gameplay/drops.js (main wires)
    this.xp = null;             // gameplay/xp.js (main wires)
    this.onPlayerDamage = null; // (n, cause) -> stats.damage
    this.onExplode = null;      // (x, y, z) -> renderer/audio hook (M7 sound)
    this.onMobHurt = null;      // () -> M7 sound
    this.onShoot = null;        // () -> M7 arrow sound
    this.peaceful = false;      // M7 pause-menu setting: no hostile spawns/burns
    this._aiTimer = 0;
    this._spawnTimer = 0;
  }

  hostiles() { return this.list.filter((m) => m.def.hostile && !m.dead); }
  passives() { return this.list.filter((m) => !m.def.hostile && !m.dead); }

  spawn(type, x, y, z) {
    if (!MOB_TYPES[type] || this.list.length >= MAX_MOBS) return null;
    const m = new Mob(type, x, y, z);
    this.list.push(m);
    return m;
  }

  // Player attack / burn / explosion damage path. dir (optional) knocks back.
  damageMob(mob, n, dir = null, srcPos = null) {
    if (mob.dead || n <= 0) return;
    mob.hp -= n;
    mob.hitFlash = 0.15;
    if (this.onMobHurt) this.onMobHurt();
    if (dir) {
      mob.vel.x += dir.x * 6;
      mob.vel.z += dir.z * 6;
      mob.vel.y += 3;
    }
    mob.provoked = true;
    if (!mob.def.hostile) {
      mob.state = 'flee';
      mob.fleeTime = 4;
      mob.fleeFrom = srcPos ? { x: srcPos.x, z: srcPos.z } : { x: mob.pos.x - (dir ? dir.x : 0), z: mob.pos.z - (dir ? dir.z : 0) };
    }
    if (mob.hp <= 0) {
      mob.dead = true;
      mob.deathTime = 0;
      if (!mob.noLoot) {
        this._spawnDrops(mob);
        if (this.xp) this.xp.add(mob.def.xp);
      }
    }
  }

  _spawnDrops(mob) {
    if (!this.drops) return;
    for (const d of mob.def.drops) {
      if (this.rng() >= d.chance) continue;
      const n = d.n[0] + Math.floor(this.rng() * (d.n[1] - d.n[0] + 1));
      if (n <= 0) continue;
      const slot = parseKey(d.key);
      slot.count = n;
      this.drops.spawn(slot, mob.pos.x, mob.pos.y + mob.def.h / 2, mob.pos.z);
    }
  }

  onChunkLit(chunk) {
    for (const s of this.spawner.passiveSpawnForChunk(chunk)) {
      if (this.passives().length >= 8 || this.list.length >= MAX_MOBS) break;
      this.spawn(s.type, s.x, s.y, s.z);
    }
  }

  // ctx: {playerPos, playerAlive, isNight, skyFactor}
  update(dt, ctx) {
    const aiCtx = {
      world: this.world,
      playerPos: ctx.playerPos,
      playerAlive: ctx.playerAlive,
      isNight: ctx.isNight,
      rng: this.rng,
      damagePlayer: (n, cause) => { if (this.onPlayerDamage) this.onPlayerDamage(n, cause); },
      shootArrow: (mob, from, to) => this._shootArrow(mob, from, to),
    };

    this._aiTimer += dt;
    const aiTick = this._aiTimer >= AI_INTERVAL;
    if (aiTick) this._aiTimer = 0;

    this._spawnTimer += dt;
    if (this._spawnTimer >= 1) {
      this._spawnTimer = 0;
      this._perSecond(ctx);
    }

    for (let i = this.list.length - 1; i >= 0; i--) {
      const m = this.list[i];
      m.age += dt;
      m.attackCd = Math.max(0, m.attackCd - dt);
      m.shootCd = Math.max(0, m.shootCd - dt);
      m.hitFlash = Math.max(0, m.hitFlash - dt);
      if (m.fleeTime > 0) m.fleeTime -= dt;

      if (m.dead) {
        m.deathTime += dt;
        if (m.deathTime > 0.8) this.list.splice(i, 1);
        continue;
      }

      if (aiTick) tickAI(m, aiCtx);
      this._motion(m, dt);
      this._blasterFuse(m, dt, ctx);
      this._stuck(m, dt);

      // Despawn by distance.
      const d = dist2D(m.pos, ctx.playerPos);
      if (m.def.hostile && d > 64) this.list.splice(i, 1);
      else if (!m.def.hostile && d > 96) this.list.splice(i, 1);
    }

    this.projectiles.update(dt, ctx.playerPos, (n) => {
      if (this.onPlayerDamage) this.onPlayerDamage(n, 'bowman');
    });
  }

  _perSecond(ctx) {
    // Daylight burn: shambler/bowman under open sky (light 15 at the head).
    for (const m of this.list) {
      if (m.dead || !m.def.burns || ctx.isNight || this.peaceful) continue;
      const headY = Math.floor(m.pos.y + m.def.h);
      if (this.world.getSky(Math.floor(m.pos.x), headY, Math.floor(m.pos.z)) >= 15) {
        m.burnTimer += 1;
        if (m.burnTimer >= 1) {
          m.burnTimer = 0;
          this.damageMob(m, BURN_DPS);
        }
      } else {
        m.burnTimer = 0;
      }
    }
    // Hostile spawning: night only, gated by the M7 peaceful-mode setting.
    if (ctx.isNight && !this.peaceful) {
      const s = this.spawner.trySpawnHostile(ctx, this.hostiles().length);
      if (s && this.list.length < MAX_MOBS) this.spawn(s.type, s.x, s.y, s.z);
    }
  }

  _shootArrow(mob, from, to) {
    const d = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
    const len = Math.hypot(d.x, d.y, d.z) || 1;
    const SPEED = 14;
    this.projectiles.spawn(from.x, from.y, from.z, {
      x: d.x / len * SPEED, y: d.y / len * SPEED, z: d.z / len * SPEED,
    });
    if (this.onShoot) this.onShoot();
  }

  _motion(m, dt) {
    const t = m.moveTarget;
    let tx = 0, tz = 0, sp = 0;
    if (t) {
      const dx = t.x - m.pos.x, dz = t.z - m.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.1) { tx = dx / d; tz = dz / d; sp = t.speed; }
    }
    m.vel.x = tx * sp;
    m.vel.z = tz * sp;
    m.vel.y = Math.max(m.vel.y - GRAVITY * dt, TERMINAL);
    const res = moveBody(this.world, m.pos, m.vel, dt, m.def.w / 2, m.def.h);
    m.onGround = res.onGround;
    // Auto-jump when horizontally blocked (crawler jumps 2 blocks).
    if (res.hBlocked && res.onGround && sp > 0) m.vel.y = m.def.jumpsHigh ? 11 : 9;
    if (sp > 0) m.yaw = Math.atan2(tx, tz);
  }

  _blasterFuse(m, dt, ctx) {
    if (!m.def.explodes || m.dead) return;
    const d = dist2D(m.pos, ctx.playerPos);
    if (m.fuse < 0) {
      if (m.state === 'chase' && d <= FUSE_RANGE) m.fuse = FUSE_TIME;
      return;
    }
    if (d >= FUSE_CANCEL || !ctx.playerAlive) { m.fuse = -1; return; } // escaped
    m.fuse -= dt;
    if (m.fuse <= 0) {
      m.noLoot = true;
      this.damageMob(m, 9999);
      explode(this.world, m.pos.x, m.pos.y + 0.5, m.pos.z, this.drops, this.rng);
      if (ctx.playerAlive) {
        const dmg = explosionDamage(m.pos, { x: ctx.playerPos.x, y: ctx.playerPos.y + 0.9, z: ctx.playerPos.z });
        if (dmg > 0 && this.onPlayerDamage) this.onPlayerDamage(dmg, 'explosion');
      }
      if (this.onExplode) this.onExplode(m.pos.x, m.pos.y, m.pos.z);
    }
  }

  // Stuck detection: while wanting to move, measure progress over 2s windows.
  _stuck(m, dt) {
    if (!m.moveTarget || m.dead) { m._progTimer = 0; m._progRef = { x: m.pos.x, z: m.pos.z }; return; }
    m._progTimer += dt;
    if (m._progTimer >= 2) {
      const moved = Math.hypot(m.pos.x - m._progRef.x, m.pos.z - m._progRef.z);
      if (moved < 0.5) m.stuckFlag = true;
      m._progTimer = 0;
      m._progRef = { x: m.pos.x, z: m.pos.z };
    }
  }
}

export function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}
