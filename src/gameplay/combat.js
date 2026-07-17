// gameplay/combat.js — player melee attacks vs mobs. DOM-free, three-free.
// main.js checks pickMobTarget on LMB mousedown BEFORE starting the block
// break, so a click that starts on a mob attacks instead of breaking.
// Damage: swords 4/5/6/7 by tier, everything else 1. Knockback: look dir * 6
// horizontal + 3 up (applied in entities/mobs.js damageMob).

import { getItem } from './items.js';

export const SWORD_DAMAGE = [1, 4, 5, 6, 7]; // index by tool tier (0 = no sword)
export const ATTACK_REACH = 3.5;

export function attackDamage(slot) {
  if (slot && slot.kind === 'item') {
    const def = getItem(slot.id);
    if (def && def.tool === 'sword') return SWORD_DAMAGE[def.tier];
  }
  return 1;
}

// Ray vs mob AABBs (feet-centered, width x height). Returns the closest mob
// along the look direction within reach, or null.
export function pickMobTarget(mobs, origin, dir, reach = ATTACK_REACH) {
  let best = null, bestT = reach;
  for (const m of mobs) {
    if (m.dead) continue;
    const t = rayAABB(origin, dir, m.pos, m.def.w, m.def.h);
    if (t !== null && t < bestT) { best = m; bestT = t; }
  }
  return best;
}

// Slab-method ray/AABB; pos is feet center. Returns t along dir or null.
export function rayAABB(o, d, feet, w, h) {
  const min = { x: feet.x - w / 2, y: feet.y, z: feet.z - w / 2 };
  const max = { x: feet.x + w / 2, y: feet.y + h, z: feet.z + w / 2 };
  let tmin = 0, tmax = Infinity;
  for (const ax of ['x', 'y', 'z']) {
    if (Math.abs(d[ax]) < 1e-9) {
      if (o[ax] < min[ax] || o[ax] > max[ax]) return null;
    } else {
      let t1 = (min[ax] - o[ax]) / d[ax], t2 = (max[ax] - o[ax]) / d[ax];
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  return tmin;
}
