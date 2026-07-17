// gameplay/drops.js — dropped-item entity state. DOM-free, three-free (node tests).
// render/droprenderer.js draws this list. Entities carry a slot {kind,id,count}
// (M5: item drops like coal/gems, furnace spills); M6 mob drops reuse spawn().

const GRAVITY = 12;        // lighter than the player
const ARM_TIME = 0.5;      // seconds before magnet can engage
const MAGNET_DIST = 1.6;
const COLLECT_DIST = 0.6;
const MAGNET_ACCEL = 12;
const LIFETIME = 60;       // seconds
const MAX_DROPS = 200;
const HALF = 0.15;         // half of the 0.3 render cube

export class Drops {
  constructor(world) {
    this.world = world;
    this.list = [];
  }

  // slotOrBlockId: a slot {kind,id,count?} or a bare block id (M2 call sites).
  spawn(slotOrBlockId, x, y, z) {
    const slot = typeof slotOrBlockId === 'number'
      ? { kind: 'block', id: slotOrBlockId, count: 1 }
      : { ...slotOrBlockId };
    if (slot.count === undefined) slot.count = 1;
    this.list.push({
      slot,
      pos: { x, y, z },
      vel: { x: (Math.random() - 0.5) * 1.5, y: 3, z: (Math.random() - 0.5) * 1.5 },
      age: 0,
    });
    if (this.list.length > MAX_DROPS) this.list.shift(); // oldest despawn
  }

  // playerPos = player feet center. hotbar may be a stub in tests.
  update(dt, playerPos, hotbar) {
    const px = playerPos.x, py = playerPos.y + 0.9, pz = playerPos.z; // player center
    for (let i = this.list.length - 1; i >= 0; i--) {
      const d = this.list[i];
      d.age += dt;
      if (d.age > LIFETIME) { this.list.splice(i, 1); continue; }

      const dx = px - d.pos.x, dy = py - d.pos.y, dz = pz - d.pos.z;
      const dist = Math.hypot(dx, dy, dz);
      if (d.age > ARM_TIME && dist < MAGNET_DIST) {
        if (dist < COLLECT_DIST) {
          if (hotbar) { // overflow deleted (M2 simplification)
            if (d.slot.kind === 'block') hotbar.addBlock(d.slot.id, d.slot.count);
            else hotbar.addItem(d.slot.id, d.slot.count);
          }
          this.list.splice(i, 1);
          continue;
        }
        const k = MAGNET_ACCEL * dt / Math.max(dist, 1e-6);
        d.vel.x += dx * k; d.vel.y += dy * k; d.vel.z += dz * k;
      } else {
        d.vel.y -= GRAVITY * dt;
      }

      // Vertical integrate, rest on solid below (no bounce).
      let ny = d.pos.y + d.vel.y * dt;
      if (d.vel.y <= 0) {
        const belowY = Math.floor(ny - HALF);
        if (this.world.isSolidForPhysics(Math.floor(d.pos.x), belowY, Math.floor(d.pos.z))) {
          ny = belowY + 1 + HALF;
          d.vel.y = 0;
        }
      }
      // Horizontal integrate + damping (no wall collision for drops in M2).
      const damp = Math.max(0, 1 - 3 * dt);
      d.pos.x += d.vel.x * dt;
      d.pos.z += d.vel.z * dt;
      d.vel.x *= damp;
      d.vel.z *= damp;
      d.pos.y = ny;
    }
  }
}
