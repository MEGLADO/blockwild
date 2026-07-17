// player/raycast.js — Amanatides & Woo voxel DDA. DOM-free, three-free (node tests).
// dir should be normalized (t then equals world-space distance). Hits `targetable`
// blocks (all solids + torches; skips air/water). Returns the hit voxel + the face
// normal pointing back toward the ray origin, or null. Used by
// gameplay/interaction.js; M6 reuses it for line-of-sight checks.

import { isTargetable } from '../world/blocks.js';

export function raycast(world, origin, dir, maxDist = 5) {
  let x = Math.floor(origin.x), y = Math.floor(origin.y), z = Math.floor(origin.z);

  const stepX = Math.sign(dir.x), stepY = Math.sign(dir.y), stepZ = Math.sign(dir.z);
  // t to cross one voxel per axis; non-finite direction -> +Infinity (never chosen).
  const tDeltaX = dir.x !== 0 ? Math.abs(1 / dir.x) : Infinity;
  const tDeltaY = dir.y !== 0 ? Math.abs(1 / dir.y) : Infinity;
  const tDeltaZ = dir.z !== 0 ? Math.abs(1 / dir.z) : Infinity;
  // t to the first voxel boundary per axis (works for negative directions too:
  // both factors keep the same sign).
  let tMaxX = dir.x !== 0 ? (stepX > 0 ? (x + 1 - origin.x) : (origin.x - x)) * tDeltaX : Infinity;
  let tMaxY = dir.y !== 0 ? (stepY > 0 ? (y + 1 - origin.y) : (origin.y - y)) * tDeltaY : Infinity;
  let tMaxZ = dir.z !== 0 ? (stepZ > 0 ? (z + 1 - origin.z) : (origin.z - z)) * tDeltaZ : Infinity;

  // Starting voxel counts as a hit (camera should never be inside one, but be safe).
  let block = world.getBlock(x, y, z);
  if (isTargetable(block)) return { x, y, z, nx: 0, ny: 1, nz: 0, block };

  let nx = 0, ny = 0, nz = 0;
  for (;;) {
    if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
      if (tMaxX > maxDist) return null;
      x += stepX; tMaxX += tDeltaX; nx = -stepX; ny = 0; nz = 0;
    } else if (tMaxY <= tMaxZ) {
      if (tMaxY > maxDist) return null;
      y += stepY; tMaxY += tDeltaY; nx = 0; ny = -stepY; nz = 0;
    } else {
      if (tMaxZ > maxDist) return null;
      z += stepZ; tMaxZ += tDeltaZ; nx = 0; ny = 0; nz = -stepZ;
    }
    block = world.getBlock(x, y, z);
    if (isTargetable(block)) return { x, y, z, nx, ny, nz, block };
  }
}
