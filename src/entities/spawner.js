// entities/spawner.js — mob spawning rules. DOM-free, three-free (node tests).
// Hostiles: one attempt per night second — random x,z in a 24-48 ring around
// the player, ground found by a downward chunk scan (not heightAt: blocks may
// be edited), combined light (sky*skyFactor, torch) must be < 8, cap 10
// hostiles within 64. Despawn beyond 64 (mobs.js). Daylight burn check for
// shambler/bowman is in mobs.js _perSecond.
// Passives: when a chunk is first lit (world.onChunkLit), a deterministic
// hash of its coords decides 1-3 animals on grass in plains/forest (so a given
// chunk always yields the same animals), cap 8, despawn beyond 96.

import { WORLD_H, CHUNK_X, CHUNK_Z, SEED } from '../core/config.js';
import { BLOCK, isSolid } from '../world/blocks.js';
import { hash2 } from '../core/rng.js';
import { biomeAt } from '../world/worldgen.js';

const HOSTILE_TYPES = ['shambler', 'bowman', 'crawler', 'blaster'];
const PASSIVE_TYPES = ['pig', 'cow', 'chicken', 'sheep'];
const HOSTILE_CAP = 10;
const LIGHT_MAX = 8;

export class Spawner {
  constructor(world, rng = Math.random) {
    this.world = world;
    this.rng = rng;
  }

  // Highest solid block + 1 at (x, z), or null. Edits are seen because this
  // reads the live chunk data.
  surfaceY(x, z) {
    for (let y = WORLD_H - 1; y >= 1; y--) {
      if (isSolid(this.world.getBlock(x, y, z))) return y + 1;
    }
    return null;
  }

  // Combined effective light at a cell (0..15).
  lightAt(x, y, z, skyFactor) {
    return Math.max(
      this.world.getSky(x, y, z) * skyFactor,
      this.world.getBlk(x, y, z),
    );
  }

  canSpawnHostileAt(x, y, z, skyFactor) {
    return this.lightAt(x, y, z, skyFactor) < LIGHT_MAX;
  }

  // One hostile spawn attempt. ctx: {playerPos, skyFactor}. Returns
  // {type, x, y, z} or null (ring is 24-48, so distance rules hold by
  // construction).
  trySpawnHostile(ctx, hostileCount) {
    if (hostileCount >= HOSTILE_CAP) return null;
    const p = ctx.playerPos;
    const a = this.rng() * Math.PI * 2;
    const dist = 24 + this.rng() * 24;
    const x = Math.floor(p.x + Math.cos(a) * dist);
    const z = Math.floor(p.z + Math.sin(a) * dist);
    const y = this.surfaceY(x, z);
    if (y === null) return null;
    if (!this.canSpawnHostileAt(x, y, z, ctx.skyFactor)) return null;
    const type = HOSTILE_TYPES[Math.floor(this.rng() * HOSTILE_TYPES.length)];
    return { type, x: x + 0.5, y, z: z + 0.5 };
  }

  // Deterministic passive population for a freshly lit chunk: same chunk
  // coords -> same decision. Returns [{type, x, y, z}] (possibly empty).
  passiveSpawnForChunk(chunk) {
    const { cx, cz } = chunk;
    if (hash2(SEED ^ 0xbe5, cx, cz) >= 0.1) return [];
    const count = 1 + Math.floor(hash2(SEED ^ 0xbe6, cx, cz) * 3); // 1-3
    const out = [];
    for (let i = 0; i < count; i++) {
      const lx = Math.floor(hash2(SEED ^ (0xbe7 + i), cx, cz) * CHUNK_X);
      const lz = Math.floor(hash2(SEED ^ (0xbf7 + i), cx, cz) * CHUNK_Z);
      const x = cx * CHUNK_X + lx, z = cz * CHUNK_Z + lz;
      const biome = biomeAt(x, z);
      if (biome !== 'plains' && biome !== 'forest') continue;
      // Stand on grass with 2 air above.
      for (let y = WORLD_H - 1; y >= 1; y--) {
        const id = this.world.getBlock(x, y, z);
        if (id === BLOCK.AIR) continue;
        if (id === BLOCK.GRASS &&
            this.world.getBlock(x, y + 1, z) === BLOCK.AIR &&
            this.world.getBlock(x, y + 2, z) === BLOCK.AIR) {
          const type = PASSIVE_TYPES[Math.floor(hash2(SEED ^ (0xc07 + i), cx, cz) * PASSIVE_TYPES.length)];
          out.push({ type, x: x + 0.5, y: y + 1, z: z + 0.5 });
        }
        break;
      }
    }
    return out;
  }
}
