// world/mesher.js — per-chunk culled meshing to plain JS arrays. DOM-free, three-free.
// render/chunkrenderer.js converts the arrays to BufferGeometry.
// M3: light is baked into `colors` — smooth MC-style per-corner sampling of the
// chunk's sky/blk light volumes (world/lighting.js) with a small ambient-
// occlusion term, combined per vertex as
//   rgb = max(skyWhite * skyLevel * skyFactor, torchWarm * blkLevel) * ao * faceShade
// where skyFactor is the quantized day/night bucket (0.15..1, world/daycycle.js).
// Emits one opaque (alphaTest-cutout) bucket and one water bucket per chunk;
// 'cross' model blocks (torch) go into the opaque bucket as two diagonal quads,
// each emitted with both windings so no DoubleSide material is needed.

import { CHUNK_X, CHUNK_Z, WORLD_H, CHUNK_AREA } from '../core/config.js';
import { BLOCKS, BLOCK, isOpaque, isWater, waterLevel } from './blocks.js';

// Baked-light color model (component-wise max, never added).
const SKY_WHITE = [1.0, 0.98, 0.92];
const TORCH_WARM = [1.0, 0.75, 0.45];
const AO_STEP = 0.12;   // darkening per opaque occluding cell around a corner
const AO_MIN = 0.25;

// uv: [0,0] = tile top-left, [1,1] = tile bottom-right (atlas v already flipped).
// Corners listed so triangles (0,1,2),(2,1,3) wind CCW seen from outside.
const FACES = [
  { dir: [-1, 0, 0], shade: 0.75, corners: [ // -X
    { pos: [0, 1, 0], uv: [0, 0] }, { pos: [0, 0, 0], uv: [0, 1] },
    { pos: [0, 1, 1], uv: [1, 0] }, { pos: [0, 0, 1], uv: [1, 1] },
  ] },
  { dir: [1, 0, 0], shade: 0.75, corners: [ // +X
    { pos: [1, 1, 1], uv: [0, 0] }, { pos: [1, 0, 1], uv: [0, 1] },
    { pos: [1, 1, 0], uv: [1, 0] }, { pos: [1, 0, 0], uv: [1, 1] },
  ] },
  { dir: [0, -1, 0], shade: 0.5, corners: [ // -Y
    { pos: [1, 0, 1], uv: [1, 0] }, { pos: [0, 0, 1], uv: [0, 0] },
    { pos: [1, 0, 0], uv: [1, 1] }, { pos: [0, 0, 0], uv: [0, 1] },
  ] },
  { dir: [0, 1, 0], shade: 1.0, corners: [ // +Y
    { pos: [0, 1, 1], uv: [0, 0] }, { pos: [1, 1, 1], uv: [1, 0] },
    { pos: [0, 1, 0], uv: [0, 1] }, { pos: [1, 1, 0], uv: [1, 1] },
  ] },
  { dir: [0, 0, -1], shade: 0.6, corners: [ // -Z
    { pos: [1, 0, 0], uv: [0, 1] }, { pos: [0, 0, 0], uv: [1, 1] },
    { pos: [1, 1, 0], uv: [0, 0] }, { pos: [0, 1, 0], uv: [1, 0] },
  ] },
  { dir: [0, 0, 1], shade: 0.6, corners: [ // +Z
    { pos: [0, 0, 1], uv: [0, 1] }, { pos: [1, 0, 1], uv: [1, 1] },
    { pos: [0, 1, 1], uv: [0, 0] }, { pos: [1, 1, 1], uv: [1, 0] },
  ] },
];

// The two axes tangent to each face (the face normal axis is the third one),
// used to find the 4 light cells around a face corner.
const FACE_TANGENTS = FACES.map((face) => {
  const normalAxis = face.dir.findIndex((d) => d !== 0);
  return [0, 1, 2].filter((a) => a !== normalAxis);
});

function newBucket() {
  return { positions: [], normals: [], uvs: [], colors: [], indices: [] };
}

// meshChunk(chunk, world, tileUV, skyFactor): tileUV maps tile name ->
// [u0,v0,u1,v1] with v0 the TOP of the tile in WebGL space. world.getBlock
// supplies out-of-chunk block neighbors and world.getSky/getBlk out-of-chunk
// light so cross-chunk faces cull and light seamlessly. skyFactor is the
// quantized day/night bucket (0.15..1); defaults to full day.
export function meshChunk(chunk, world, tileUV, skyFactor = 1) {
  const opaque = newBucket();
  const water = newBucket();
  const x0 = chunk.cx * CHUNK_X;
  const z0 = chunk.cz * CHUNK_Z;
  const data = chunk.data, skyArr = chunk.sky, blkArr = chunk.blk;

  const blockAt = (wx, y, wz) => {
    const lx = wx - x0, lz = wz - z0;
    if (lx >= 0 && lx < CHUNK_X && lz >= 0 && lz < CHUNK_Z) {
      if (y < 0 || y >= WORLD_H) return BLOCK.AIR;
      return data[y * CHUNK_AREA + lz * CHUNK_X + lx];
    }
    return world.getBlock(wx, y, wz);
  };
  const skyAt = (wx, y, wz) => {
    if (y < 0) return 0;
    if (y >= WORLD_H) return 15;
    const lx = wx - x0, lz = wz - z0;
    if (lx >= 0 && lx < CHUNK_X && lz >= 0 && lz < CHUNK_Z) return skyArr[y * CHUNK_AREA + lz * CHUNK_X + lx];
    return world.getSky(wx, y, wz);
  };
  const blkAt = (wx, y, wz) => {
    if (y < 0 || y >= WORLD_H) return 0;
    const lx = wx - x0, lz = wz - z0;
    if (lx >= 0 && lx < CHUNK_X && lz >= 0 && lz < CHUNK_Z) return blkArr[y * CHUNK_AREA + lz * CHUNK_X + lx];
    return world.getBlk(wx, y, wz);
  };

  // Smooth per-corner light: average the 4 cells on the face's tangent plane
  // around the corner (the neighbor cell N plus its 3 orthogonal neighbors),
  // skipping opaque cells; each opaque cell instead adds an AO darkening term.
  // Writes [r,g,b] into out (no per-vertex allocation).
  const cornerLight = (nx, ny, nz, t1, o1, t2, o2, shade, useAO, out) => {
    let skySum = 0, blkSum = 0, cnt = 0, occ = 0;
    for (let i = 0; i < 4; i++) {
      let sx = nx, sy = ny, sz = nz;
      if (i & 1) { if (t1 === 0) sx += o1; else if (t1 === 1) sy += o1; else sz += o1; }
      if (i & 2) { if (t2 === 0) sx += o2; else if (t2 === 1) sy += o2; else sz += o2; }
      if (isOpaque(blockAt(sx, sy, sz))) { occ++; continue; }
      skySum += skyAt(sx, sy, sz);
      blkSum += blkAt(sx, sy, sz);
      cnt++;
    }
    const inv = cnt > 0 ? 1 / (cnt * 15) : 0;
    const sl = skySum * inv * skyFactor;
    const bl = blkSum * inv;
    const ao = useAO && occ > 0 ? Math.max(AO_MIN, 1 - AO_STEP * occ) : 1;
    const k = ao * shade;
    out[0] = Math.max(SKY_WHITE[0] * sl, TORCH_WARM[0] * bl) * k;
    out[1] = Math.max(SKY_WHITE[1] * sl, TORCH_WARM[1] * bl) * k;
    out[2] = Math.max(SKY_WHITE[2] * sl, TORCH_WARM[2] * bl) * k;
    return out;
  };

  const rgb = [0, 0, 0]; // cornerLight scratch

  for (let y = 0; y < WORLD_H; y++) {
    for (let lz = 0; lz < CHUNK_Z; lz++) {
      for (let lx = 0; lx < CHUNK_X; lx++) {
        const id = data[y * CHUNK_AREA + lz * CHUNK_X + lx];
        if (id === BLOCK.AIR) continue;
        const def = BLOCKS[id];
        const wx = x0 + lx, wz = z0 + lz;

        // 'cross' model (torch): two diagonal intersecting quads, full cell
        // height corner-to-corner, both windings each (no DoubleSide needed),
        // no face shade; light is sampled from the block's own cell.
        if (def.model === 'cross') {
          const rect = tileUV[def.tex.side];
          if (!rect) continue;
          const [u0, v0, u1, v1] = rect;
          const sl = skyAt(wx, y, wz) / 15 * skyFactor;
          const bl = blkAt(wx, y, wz) / 15;
          const cr = Math.max(SKY_WHITE[0] * sl, TORCH_WARM[0] * bl);
          const cg = Math.max(SKY_WHITE[1] * sl, TORCH_WARM[1] * bl);
          const cb = Math.max(SKY_WHITE[2] * sl, TORCH_WARM[2] * bl);
          const SQ = Math.SQRT1_2;
          const QUADS = [
            { c: [[0, 0, 0], [1, 0, 1], [0, 1, 0], [1, 1, 1]], n: [-SQ, 0, SQ] }, // along (1,0,1)
            { c: [[0, 0, 1], [1, 0, 0], [0, 1, 1], [1, 1, 0]], n: [SQ, 0, SQ] },  // along (1,0,-1)
          ];
          for (const q of QUADS) {
            for (const flip of [1, -1]) {
              const base = opaque.positions.length / 3;
              for (let c = 0; c < 4; c++) {
                opaque.positions.push(lx + q.c[c][0], y + q.c[c][1], lz + q.c[c][2]);
                opaque.normals.push(q.n[0] * flip, 0, q.n[2] * flip);
                opaque.uvs.push(
                  u0 + q.c[c][0] * (u1 - u0),
                  q.c[c][1] === 1 ? v0 : v1,
                );
                opaque.colors.push(cr, cg, cb);
              }
              if (flip === 1) {
                opaque.indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
              } else {
                opaque.indices.push(base, base + 2, base + 1, base + 2, base + 3, base + 1);
              }
            }
          }
          continue;
        }

        const isWat = isWater(id); // source + 7 flowing levels (M4)
        const bucket = isWat ? water : opaque;

        for (let f = 0; f < 6; f++) {
          const face = FACES[f];
          const nid = blockAt(wx + face.dir[0], y + face.dir[1], wz + face.dir[2]);
          if (isWat) {
            if (isWater(nid) || isOpaque(nid)) continue;
          } else {
            if (nid === id || isOpaque(nid)) continue;
          }

          // Water visual height (M4): source tops sit at 14/16 (M3 behavior,
          // top face only); flowing level L tops at (7-L)/7 * 13/16 + 1/16 on
          // the top face AND the side faces (their walls reach their own
          // level's surface). Applies when the block above is not water.
          let topH = 1; // vertex height for top corners of this face
          if (isWat && !isWater(blockAt(wx, y + 1, wz))) {
            const level = waterLevel(id);
            const h = level === 0 ? 14 / 16 : (7 - level) / 7 * 13 / 16 + 1 / 16;
            if (face.dir[1] === 1) topH = h;
            else if (face.dir[1] === 0 && level > 0) topH = h; // flowing sides
          }

          const texName = face.dir[1] === 1 ? def.tex.top : face.dir[1] === -1 ? def.tex.bottom : def.tex.side;
          const rect = tileUV[texName];
          if (!rect) continue;
          const [u0, v0, u1, v1] = rect;

          // The light cell for this face is the neighbor cell in front of it.
          const nx = wx + face.dir[0], ny = y + face.dir[1], nz = wz + face.dir[2];
          const [t1, t2] = FACE_TANGENTS[f];

          const base = bucket.positions.length / 3;
          for (let c = 0; c < 4; c++) {
            const corner = face.corners[c];
            bucket.positions.push(
              lx + corner.pos[0],
              corner.pos[1] === 1 ? y + topH : y,
              lz + corner.pos[2],
            );
            bucket.normals.push(face.dir[0], face.dir[1], face.dir[2]);
            bucket.uvs.push(
              u0 + corner.uv[0] * (u1 - u0),
              v0 + corner.uv[1] * (v1 - v0),
            );
            cornerLight(
              nx, ny, nz,
              t1, corner.pos[t1] === 1 ? 1 : -1,
              t2, corner.pos[t2] === 1 ? 1 : -1,
              face.shade, !isWat, rgb,
            );
            bucket.colors.push(rgb[0], rgb[1], rgb[2]);
          }
          bucket.indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
        }
      }
    }
  }
  return { opaque, water };
}
