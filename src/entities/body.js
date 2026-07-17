// entities/body.js — shared AABB move-and-collide vs the voxel grid. DOM-free,
// three-free (node tests). Factored out of player/physics.js in M6: the player
// and all mobs integrate through moveBody with the same axis order (X, Z, Y
// per substep, documented so contacts are reproducible) and the same contact
// clamping. pos is the AABB's feet center; halfW is the x/z half-extent.

const DEFAULT_MAX_DELTA = 0.5; // substep threshold (anti-tunneling)

// Move one axis, scan overlapped voxels, clamp to the nearest contact and zero
// that velocity component. Returns the contact coordinate or null.
export function moveAxis(world, pos, vel, axis, delta, halfW, height) {
  if (delta === 0) return null;
  pos[axis] += delta;

  // Voxel range overlapped by the AABB. Touching faces don't count as
  // overlap: lo = floor(min), hi = ceil(max) - 1.
  const x0 = Math.floor(pos.x - halfW), x1 = Math.ceil(pos.x + halfW) - 1;
  const y0 = Math.floor(pos.y), y1 = Math.ceil(pos.y + height) - 1;
  const z0 = Math.floor(pos.z - halfW), z1 = Math.ceil(pos.z + halfW) - 1;

  let contact = null;
  for (let vy = y0; vy <= y1; vy++) {
    for (let vz = z0; vz <= z1; vz++) {
      for (let vx = x0; vx <= x1; vx++) {
        if (!world.isSolidForPhysics(vx, vy, vz)) continue;
        const coord = axis === 'x' ? vx : axis === 'y' ? vy : vz;
        if (delta > 0) contact = contact === null ? coord : Math.min(contact, coord);
        else contact = contact === null ? coord + 1 : Math.max(contact, coord + 1);
      }
    }
  }
  if (contact === null) return null;

  if (axis === 'y') {
    pos.y = delta > 0 ? contact - height : contact;
  } else {
    pos[axis] = delta > 0 ? contact - halfW : contact + halfW;
  }
  vel[axis] = 0;
  return contact;
}

// Integrate vel*dt with substepping. Returns {onGround, hBlocked} — onGround =
// downward Y contact this call, hBlocked = any X/Z contact (auto-jump and the
// swim climb-out read it).
export function moveBody(world, pos, vel, dt, halfW, height, maxDelta = DEFAULT_MAX_DELTA) {
  const dx = vel.x * dt, dy = vel.y * dt, dz = vel.z * dt;
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) / maxDelta));
  const sx = dx / n, sy = dy / n, sz = dz / n;
  let onGround = false, hBlocked = false;
  for (let i = 0; i < n; i++) {
    if (moveAxis(world, pos, vel, 'x', sx, halfW, height) !== null) hBlocked = true;
    if (moveAxis(world, pos, vel, 'z', sz, halfW, height) !== null) hBlocked = true;
    if (moveAxis(world, pos, vel, 'y', sy, halfW, height) !== null && sy < 0) onGround = true;
  }
  return { onGround, hBlocked };
}
