// world/lighting.js — voxel flood-fill lighting. DOM-free, three-free (node tests).
// Two Uint8Array volumes per chunk: sky (sunlight) and blk (torch light), 0..15.
// lightChunk recomputes both from scratch: a full-strength vertical sunlight scan
// (MC-style: sky=15 straight down until the first opaque block), then a 6-neighbor
// BFS at level-1 per step. Both passes are seeded with light entering across the 4
// horizontal chunk borders, read through world.getSky/getBlk — missing or unlit
// neighbors read as sky 15 / blk 0, the open-sky assumption at the streaming edge.
// Leaves are non-opaque, so light passes through them at the full cost of 1 per
// cell — deliberate M3 simplification (MC attenuates leaves extra).
// Relights are always from scratch (no incremental updates): opening/closing a
// vertical sunlight column is then handled by the same code path as torch edits.

import { CHUNK_X, CHUNK_Z, WORLD_H, CHUNK_AREA, CHUNK_VOLUME } from '../core/config.js';
import { BLOCKS, isOpaque } from './blocks.js';

const now = () => (globalThis.performance ? globalThis.performance.now() : Date.now());

// Shared BFS scratch (lightChunk is not reentrant — single-threaded game loop).
// A cell is only re-enqueued when its level improves, so the queue very rarely
// exceeds one volume; 4 volumes of headroom + a drop-on-full guard for the
// pathological case (a skipped enqueue just leaves that cell slightly dark).
const queue = new Int32Array(CHUNK_VOLUME * 4);
let head = 0, tail = 0;

function push(idx) { if (tail < queue.length) queue[tail++] = idx; }

// 6-neighbor BFS at level-1 per step over non-opaque cells, in-chunk only.
function flood(data, arr) {
  while (head < tail) {
    const idx = queue[head++];
    const level = arr[idx] - 1;
    if (level <= 0) continue;
    const y = idx >> 8, lz = (idx >> 4) & (CHUNK_Z - 1), lx = idx & (CHUNK_X - 1);
    let n;
    if (lx > 0)            { n = idx - 1;          if (arr[n] < level && !isOpaque(data[n])) { arr[n] = level; push(n); } }
    if (lx < CHUNK_X - 1)  { n = idx + 1;          if (arr[n] < level && !isOpaque(data[n])) { arr[n] = level; push(n); } }
    if (lz > 0)            { n = idx - CHUNK_X;    if (arr[n] < level && !isOpaque(data[n])) { arr[n] = level; push(n); } }
    if (lz < CHUNK_Z - 1)  { n = idx + CHUNK_X;    if (arr[n] < level && !isOpaque(data[n])) { arr[n] = level; push(n); } }
    if (y > 0)             { n = idx - CHUNK_AREA; if (arr[n] < level && !isOpaque(data[n])) { arr[n] = level; push(n); } }
    if (y < WORLD_H - 1)   { n = idx + CHUNK_AREA; if (arr[n] < level && !isOpaque(data[n])) { arr[n] = level; push(n); } }
  }
}

// Pull light in across the 4 horizontal borders via a world accessor
// (world.getSky / world.getBlk). get(x, y, z) is the neighbor cell's level.
function pullBorders(world, chunk, arr, x0, z0, get) {
  const data = chunk.data;
  for (let lz = 0; lz < CHUNK_Z; lz++) {
    for (let y = 0; y < WORLD_H; y++) {
      const row = y * CHUNK_AREA + lz * CHUNK_X;
      let idx = row;                       // -X border (lx = 0)
      let v = get(x0 - 1, y, z0 + lz) - 1;
      if (v > arr[idx] && !isOpaque(data[idx])) { arr[idx] = v; push(idx); }
      idx = row + CHUNK_X - 1;             // +X border (lx = 15)
      v = get(x0 + CHUNK_X, y, z0 + lz) - 1;
      if (v > arr[idx] && !isOpaque(data[idx])) { arr[idx] = v; push(idx); }
    }
  }
  for (let lx = 0; lx < CHUNK_X; lx++) {
    for (let y = 0; y < WORLD_H; y++) {
      let idx = y * CHUNK_AREA + lx;       // -Z border (lz = 0)
      let v = get(x0 + lx, y, z0 - 1) - 1;
      if (v > arr[idx] && !isOpaque(data[idx])) { arr[idx] = v; push(idx); }
      idx = y * CHUNK_AREA + (CHUNK_Z - 1) * CHUNK_X + lx; // +Z border (lz = 15)
      v = get(x0 + lx, y, z0 + CHUNK_Z) - 1;
      if (v > arr[idx] && !isOpaque(data[idx])) { arr[idx] = v; push(idx); }
    }
  }
}

// Recompute chunk.sky and chunk.blk from scratch and mark the chunk lit.
export function lightChunk(world, chunk) {
  const t0 = now();
  const data = chunk.data, sky = chunk.sky, blk = chunk.blk;
  const x0 = chunk.cx * CHUNK_X, z0 = chunk.cz * CHUNK_Z;

  // --- sky pass: vertical full-strength scan + border pull-in, then BFS ---
  sky.fill(0);
  head = 0; tail = 0;
  for (let lz = 0; lz < CHUNK_Z; lz++) {
    for (let lx = 0; lx < CHUNK_X; lx++) {
      let idx = (WORLD_H - 1) * CHUNK_AREA + lz * CHUNK_X + lx;
      for (let y = WORLD_H - 1; y >= 0; y--, idx -= CHUNK_AREA) {
        if (isOpaque(data[idx])) break;
        sky[idx] = 15;
        push(idx);
      }
    }
  }
  pullBorders(world, chunk, sky, x0, z0, (x, y, z) => world.getSky(x, y, z));
  flood(data, sky);

  // --- block-light pass: every emitting cell + border pull-in, then BFS ---
  blk.fill(0);
  head = 0; tail = 0;
  for (let idx = 0; idx < CHUNK_VOLUME; idx++) {
    const e = BLOCKS[data[idx]].emits;
    if (e > 0) { blk[idx] = e; push(idx); }
  }
  pullBorders(world, chunk, blk, x0, z0, (x, y, z) => world.getBlk(x, y, z));
  flood(data, blk);

  chunk.lit = true;
  const ms = now() - t0;
  if (ms > 10) console.warn(`lightChunk ${chunk.cx},${chunk.cz} took ${ms.toFixed(1)}ms`);
}
