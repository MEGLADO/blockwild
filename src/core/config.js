// core/config.js — world constants shared by every module.
// Pure data; imported by DOM-free and render code alike.
// M7: SEED is mutable (title screen lets the player pick it); setSeed must be
// called BEFORE any worldgen runs — world/worldgen.js recreates its noise
// fields from it (setWorldSeed). ESM live bindings propagate the value.

export const CHUNK_X = 16;
export const CHUNK_Z = 16;
export const WORLD_H = 128;
export const SEA_LEVEL = 32;
export const RENDER_DISTANCE = 6; // default; world.renderDistance is mutable (M7)

export let SEED = 1337;
export function setSeed(s) { SEED = (s >>> 0) || 1; }

export const CHUNK_AREA = CHUNK_X * CHUNK_Z;          // columns per chunk
export const CHUNK_VOLUME = CHUNK_X * WORLD_H * CHUNK_Z; // blocks per chunk
