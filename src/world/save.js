// world/save.js — world persistence. Serialization is pure and DOM-free (node
// tests); the IndexedDB store at the bottom is browser-only and defensive
// (corrupt/missing save -> null -> fresh world, never a crash).
//
// Layout: only chunks with `edited` set (world setBlock/bulkSet/overlay) are
// stored — full 32KB block arrays, simple and robust. meta carries the seed,
// world time, player state, inventory, XP and furnace block entities. On
// Continue, the chunk bytes go into world.pendingOverlay and are applied as
// each chunk generates (world.js update). New Game clears the old save.

// --- pure part (DOM-free) ------------------------------------------------------

export function serializeChunk(chunk) {
  return new Uint8Array(chunk.data); // copy
}

// save = { meta, chunks: Map<"cx,cz", Uint8Array> }
export function collectSave(world, ctx) {
  const chunks = new Map();
  for (const [key, c] of world.chunks) {
    if (c.edited) chunks.set(key, serializeChunk(c));
  }
  const meta = {
    version: 1,
    seed: ctx.seed,
    worldTime: ctx.worldTime,
    player: {
      pos: { x: ctx.player.pos.x, y: ctx.player.pos.y, z: ctx.player.pos.z },
      mode: ctx.mode,
    },
    stats: { hp: ctx.stats.hp, hunger: ctx.stats.hunger, breath: ctx.stats.breath },
    xp: { points: ctx.xp.points, level: ctx.xp.level },
    inventory: ctx.inventory.slots.map((s) => (s ? { ...s } : null)),
    furnaces: ctx.furnaces
      ? [...ctx.furnaces.furnaces.entries()].map(([k, f]) => ({ key: k, ...f }))
      : [],
  };
  return { meta, chunks };
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// Validate + queue a loaded save for application. Returns false on corrupt or
// mismatched input (caller falls back to a fresh world).
export function applySave(world, save) {
  if (!save || typeof save !== 'object') return false;
  const m = save.meta;
  if (!m || !Number.isInteger(m.seed) || !isNum(m.worldTime)) return false;
  if (m.player !== undefined) {
    const p = m.player;
    if (!p || typeof p !== 'object') return false;
    if (p.pos !== undefined && !(p.pos && isNum(p.pos.x) && isNum(p.pos.y) && isNum(p.pos.z))) return false;
  }
  for (const key of ['stats', 'xp']) {
    const o = m[key];
    if (o === undefined) continue;
    if (!o || typeof o !== 'object') return false;
    for (const v of Object.values(o)) if (!isNum(v)) return false;
  }
  if (m.inventory !== undefined && !Array.isArray(m.inventory)) return false;
  if (!(save.chunks instanceof Map)) return false;
  for (const [key, bytes] of save.chunks) {
    if (!/^-?\d+,-?\d+$/.test(key) || !(bytes instanceof Uint8Array)) return false;
  }
  world.pendingOverlay = save.chunks;
  return true;
}

// --- IndexedDB part (browser-only) ----------------------------------------------

const DB_NAME = 'blockwild';
const DB_VERSION = 1;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('meta');
      req.result.createObjectStore('chunks');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(db, store, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const out = fn(s);
    t.oncomplete = () => resolve(out && out.result !== undefined ? out.result : null);
    t.onerror = () => reject(t.error);
  });
}

export async function writeSave(save) {
  try {
    const db = await openDB();
    await tx(db, 'meta', 'readwrite', (s) => s.put(save.meta, 'meta'));
    await tx(db, 'chunks', 'readwrite', (s) => s.clear());
    await tx(db, 'chunks', 'readwrite', (s) => {
      for (const [k, v] of save.chunks) s.put(v, k);
    });
    db.close();
    return true;
  } catch (e) {
    console.warn('save failed', e);
    return false;
  }
}

export async function readSave() {
  try {
    const db = await openDB();
    const meta = await new Promise((resolve, reject) => {
      const r = db.transaction('meta').objectStore('meta').get('meta');
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => reject(r.error);
    });
    if (!meta) { db.close(); return null; }
    const chunks = new Map();
    await new Promise((resolve, reject) => {
      const r = db.transaction('chunks').objectStore('chunks').openCursor();
      r.onsuccess = () => {
        const cur = r.result;
        if (cur) { chunks.set(cur.key, cur.value); cur.continue(); }
        else resolve();
      };
      r.onerror = () => reject(r.error);
    });
    db.close();
    return { meta, chunks };
  } catch (e) {
    console.warn('save read failed', e);
    return null;
  }
}

export async function clearSave() {
  try {
    const db = await openDB();
    await tx(db, 'meta', 'readwrite', (s) => s.clear());
    await tx(db, 'chunks', 'readwrite', (s) => s.clear());
    db.close();
  } catch (e) {
    console.warn('save clear failed', e);
  }
}

export async function hasSave() {
  try {
    const db = await openDB();
    const n = await new Promise((resolve, reject) => {
      const r = db.transaction('meta').objectStore('meta').count();
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    db.close();
    return n > 0;
  } catch (e) {
    return false;
  }
}
