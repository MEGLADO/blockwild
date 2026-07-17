// world/chunk.js — 16×128×16 block storage. DOM-free (node tests).
// Index math: data[y * CHUNK_AREA + z * CHUNK_X + x] — Y-major so a full
// column sweep touches consecutive-ish pages; matches mesher/worldgen order.
// M3: two light volumes per chunk — sky (sunlight) and blk (torch light),
// 0..15 each, recomputed by world/lighting.js. `lit` is false until the first
// lightChunk pass; unlit chunks read as sky 15 / blk 0 through the world
// accessors (open-sky assumption at the streaming edge) and the sky array is
// pre-filled with 15 so a chunk meshed before its first lighting pass doesn't
// flash black. M7 saves serialize `data` as the chunk edit-delta baseline.

import { CHUNK_X, CHUNK_Z, WORLD_H, CHUNK_AREA, CHUNK_VOLUME } from '../core/config.js';

export class Chunk {
  constructor(cx, cz) {
    this.cx = cx;
    this.cz = cz;
    this.data = new Uint8Array(CHUNK_VOLUME);
    this.sky = new Uint8Array(CHUNK_VOLUME).fill(15);
    this.blk = new Uint8Array(CHUNK_VOLUME);
    this.lit = false;  // set by lightChunk (world/lighting.js)
    this.dirty = false; // set when blocks change; renderer rebuilds when true
    this.edited = false; // M7: set by world setBlock/bulkSet/overlay — saved to disk
  }

  static index(lx, y, lz) {
    return y * CHUNK_AREA + lz * CHUNK_X + lx;
  }

  inBounds(lx, y, lz) {
    return lx >= 0 && lx < CHUNK_X && lz >= 0 && lz < CHUNK_Z && y >= 0 && y < WORLD_H;
  }

  get(lx, y, lz) {
    if (!this.inBounds(lx, y, lz)) return 0;
    return this.data[y * CHUNK_AREA + lz * CHUNK_X + lx];
  }

  set(lx, y, lz, id) {
    if (!this.inBounds(lx, y, lz)) return false;
    this.data[y * CHUNK_AREA + lz * CHUNK_X + lx] = id;
    this.dirty = true;
    return true;
  }
}
