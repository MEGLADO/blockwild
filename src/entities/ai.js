// entities/ai.js — 10Hz mob state machine. DOM-free, three-free (node tests).
// tickAI decides state + moveTarget; entities/mobs.js applies movement per
// frame. States: wander (random heading / pause, new heading when stuck),
// chase (hostile, player within aggroRange with line of sight via raycast.js),
// flee (animals, 4s sprint away from the damage source). Crawler is neutral
// in daylight unless provoked (mobs.js damageMob sets provoked). Bowman keeps
// 6-12 range and asks the manager to fire an arrow every 2s with LOS. Blaster
// chase feeds the fuse logic in mobs.js.

import { raycast } from '../player/raycast.js';

// Line of sight: no targetable block between two points (water/air pass).
export function hasLOS(world, from, to) {
  const d = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
  const dist = Math.hypot(d.x, d.y, d.z);
  if (dist < 1e-6) return true;
  const dir = { x: d.x / dist, y: d.y / dist, z: d.z / dist };
  return raycast(world, from, dir, dist) === null;
}

export function tickAI(mob, ctx) {
  const def = mob.def;
  const p = ctx.playerPos;
  const dx = p.x - mob.pos.x, dz = p.z - mob.pos.z;
  const dist = Math.hypot(dx, dz);

  // Animals: flee (on damage) or wander.
  if (!def.hostile) {
    if (mob.state === 'flee' && mob.fleeTime > 0 && mob.fleeFrom) {
      const fx = mob.pos.x - mob.fleeFrom.x, fz = mob.pos.z - mob.fleeFrom.z;
      const fd = Math.hypot(fx, fz) || 1;
      mob.moveTarget = { x: mob.pos.x + fx / fd * 6, z: mob.pos.z + fz / fd * 6, speed: def.speed * 1.8 };
      return;
    }
    mob.state = 'wander';
    wanderTick(mob, ctx, def.speed);
    return;
  }

  // Hostiles: aggro needs range + LOS (+ night or provocation for the crawler).
  const neutral = def.neutral && !ctx.isNight && !mob.provoked;
  const head = { x: mob.pos.x, y: mob.pos.y + def.h * 0.85, z: mob.pos.z };
  const eye = { x: p.x, y: p.y + 1.62, z: p.z };
  const canSee = ctx.playerAlive && !neutral && dist <= def.aggroRange && hasLOS(ctx.world, head, eye);

  if (canSee) {
    mob.state = 'chase';
    if (def.ranged) {
      if (dist < 6) mob.moveTarget = { x: mob.pos.x - dx / dist * 4, z: mob.pos.z - dz / dist * 4, speed: def.speed };
      else if (dist > 12) mob.moveTarget = { x: p.x, z: p.z, speed: def.speed };
      else mob.moveTarget = null; // in the band: hold position and shoot
      if (mob.shootCd <= 0) {
        ctx.shootArrow(mob, head, eye);
        mob.shootCd = 2;
      }
    } else {
      mob.moveTarget = { x: p.x, z: p.z, speed: def.speed };
      if (dist <= def.attackRange && mob.attackCd <= 0) {
        ctx.damagePlayer(def.damage, mob.type);
        mob.attackCd = 1;
      }
    }
    return;
  }

  if (mob.state === 'chase') { mob.state = 'wander'; mob.moveTarget = null; }
  wanderTick(mob, ctx, def.speed * 0.6);
}

function wanderTick(mob, ctx, speed) {
  mob.wanderTime -= 0.1;
  if (mob.stuckFlag || mob.wanderTime <= 0) {
    mob.stuckFlag = false;
    const r = ctx.rng;
    if (r() < 0.3) { // pause
      mob.moveTarget = null;
      mob.wanderTime = 1 + r();
    } else {
      const a = r() * Math.PI * 2;
      mob.moveTarget = {
        x: mob.pos.x + Math.cos(a) * 5,
        z: mob.pos.z + Math.sin(a) * 5,
        speed,
      };
      mob.wanderTime = 2 + r() * 2;
    }
  }
}
