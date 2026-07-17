// entities/projectiles.js — bowman arrows + blaster explosions. DOM-free,
// three-free (node tests).
// Arrows: point entities with gravity 12, despawn on solid contact or after
// 10s, damage the player on proximity (< 0.6). render/mobrenderer.js draws
// them as small elongated boxes.
// explode(): destroys non-bedrock, non-water blocks in radius 3 with a
// distance falloff chance, batches the edits through world.bulkSet (one
// relight per affected chunk — never 30x setBlock), and spawns ~30% of the
// destroyed blocks' hand-rule drops. Player damage is explosionDamage()
// (max 12 at the center, 0 at 4 blocks), applied by entities/mobs.js.

import { BLOCK, isWater } from '../world/blocks.js';
import { dropFor, parseKey } from '../gameplay/items.js';

const ARROW_GRAVITY = 12;
const ARROW_LIFETIME = 10;
const HIT_DIST = 0.6;
export const EXPLODE_RADIUS = 3;
export const EXPLODE_MAX_DAMAGE = 12;
export const EXPLODE_DROP_CHANCE = 0.3;

export class Projectiles {
  constructor(world) {
    this.world = world;
    this.list = []; // [{pos, vel, age}]
  }

  spawn(x, y, z, vel) {
    this.list.push({ pos: { x, y, z }, vel: { ...vel }, age: 0 });
  }

  // onHitPlayer(n) fires when an arrow reaches the player (feet-center pos).
  update(dt, playerPos, onHitPlayer) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const a = this.list[i];
      a.age += dt;
      if (a.age > ARROW_LIFETIME) { this.list.splice(i, 1); continue; }
      a.vel.y -= ARROW_GRAVITY * dt;
      a.pos.x += a.vel.x * dt;
      a.pos.y += a.vel.y * dt;
      a.pos.z += a.vel.z * dt;
      const cell = this.world.getBlock(Math.floor(a.pos.x), Math.floor(a.pos.y), Math.floor(a.pos.z));
      if (cell !== BLOCK.AIR && !isWater(cell)) { this.list.splice(i, 1); continue; } // solid hit
      const dx = playerPos.x - a.pos.x, dy = (playerPos.y + 0.9) - a.pos.y, dz = playerPos.z - a.pos.z;
      if (Math.hypot(dx, dy, dz) < HIT_DIST) {
        if (onHitPlayer) onHitPlayer(3);
        this.list.splice(i, 1);
      }
    }
  }
}

// Distance falloff: 12 at the center, linear to 0 at 4 blocks.
export function explosionDamage(center, targetPos) {
  const dist = Math.hypot(
    targetPos.x - center.x, targetPos.y - center.y, targetPos.z - center.z);
  return Math.round(EXPLODE_MAX_DAMAGE * Math.max(0, 1 - dist / 4));
}

export function explode(world, cx, cy, cz, drops, rng = Math.random, radius = EXPLODE_RADIUS) {
  const edits = [];
  const destroyed = [];
  const rMax = radius + 0.2;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const dist = Math.hypot(dx, dy, dz);
        if (dist > rMax) continue;
        const x = Math.floor(cx + dx), y = Math.floor(cy + dy), z = Math.floor(cz + dz);
        const id = world.getBlock(x, y, z);
        if (id === BLOCK.AIR || id === BLOCK.BEDROCK || isWater(id)) continue;
        if (rng() >= 1 - dist / (radius + 1)) continue; // falloff chance
        edits.push({ x, y, z, id: BLOCK.AIR });
        destroyed.push([id, x, y, z]);
      }
    }
  }
  world.bulkSet(edits); // one relight per affected chunk

  let spawned = 0;
  if (drops) {
    for (const [id, x, y, z] of destroyed) {
      if (rng() >= EXPLODE_DROP_CHANCE) continue;
      const key = dropFor(id, null); // hand-equivalent drop rules
      if (!key) continue;
      drops.spawn(parseKey(key), x + 0.5, y + 0.5, z + 0.5);
      spawned++;
    }
  }
  return { destroyed: destroyed.length, spawned };
}
