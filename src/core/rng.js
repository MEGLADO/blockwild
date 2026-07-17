// core/rng.js — deterministic PRNG + integer hashing. DOM-free (node tests).
// mulberry32: seeded stream for noise-table shuffling and texture painters.
// hash2: position-keyed hash -> [0,1) for per-column/per-chunk variation that
// must agree across chunk borders (tree placement). hash3: 3D variant used by
// M5 ore-vein placement.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Deterministic hash of (seed, x, z) -> [0,1). Works for negative coords.
export function hash2(seed, x, z) {
  let h = seed >>> 0;
  h = Math.imul(h ^ (x | 0), 0x27d4eb2d);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= z | 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// Deterministic hash of (seed, x, y, z) -> [0,1). Works for negative coords.
export function hash3(seed, x, y, z) {
  let h = seed >>> 0;
  h = Math.imul(h ^ (x | 0), 0x27d4eb2d);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= y | 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= z | 0;
  h = Math.imul(h ^ (h >>> 14), 0x27d4eb2d);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
