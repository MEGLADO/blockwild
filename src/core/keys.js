// core/keys.js — canonical Map-key strings for chunk and voxel coordinates.
// DOM-free (node tests). Every module that keys a Map by chunk or block
// position must use these so the formats agree (e.g. world.chunks and the
// save file both use "cx,cz"). Works for negative coords.

// "cx,cz" — key for a chunk column.
export function chunkKey(cx, cz) {
  return cx + ',' + cz;
}

// "x,y,z" — key for a single voxel cell.
export function cellKey(x, y, z) {
  return x + ',' + y + ',' + z;
}
