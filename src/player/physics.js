// player/physics.js — player AABB vs voxel grid. DOM-free, three-free (node tests).
// The move-and-collide sweep itself lives in entities/body.js (shared with the
// M6 mobs; axis order X, Z, Y per substep, so contacts are reproducible).
// M4: swimming + fall distance. Water cells come from world.getBlock + isWater
// (test stubs without getBlock read as dry land, so dry-land behavior is
// unchanged). Feet in water -> swim mode: weak gravity sinking to -2, Space
// thrusts up to +4 (+5 when horizontally blocked, the climb-out assist onto
// 1-block shores), horizontal speed 2.2, no sprint, no fall accumulation.
// fallDistance accumulates -dy while airborne out of water; on landing the
// onLand callback fires with the distance (main.js applies fall damage).

import { isWater } from '../world/blocks.js';
import { moveBody } from '../entities/body.js';
import { clamp } from '../core/math.js';

export const PLAYER_WIDTH = 0.6;   // AABB x/z size
export const PLAYER_HEIGHT = 1.8;  // AABB y size
export const EYE_HEIGHT = 1.62;    // camera offset above feet

const GRAVITY = 28;          // blocks/s^2
const TERMINAL = -60;        // max fall speed
const JUMP_VEL = 9;          // ~1.25 block jump
const WALK_SPEED = 4.3;      // blocks/s
const SPRINT_SPEED = 5.7;
const MAX_DELTA = 0.5;       // substep threshold (anti-tunneling)

const SWIM_SPEED = 2.2;      // horizontal speed in water
const WATER_GRAVITY = 12;    // buoyant sink acceleration
const WATER_SINK = -2;       // max sink speed in water
const SWIM_THRUST = 40;      // Space acceleration in water
const SWIM_RISE = 4;         // max rise speed (breaches 1-block shores)
const SWIM_CLIMB = 5;        // max rise while horizontally blocked (climb-out)

export class PlayerPhysics {
  constructor(world, spawn) {
    this.world = world;
    this.pos = { x: spawn.x, y: spawn.y, z: spawn.z }; // feet center
    this.vel = { x: 0, y: 0, z: 0 };
    this.onGround = false;
    this.feetInWater = false;
    this.headInWater = false;   // feeds stats breath (gameplay/stats.js)
    this.jumped = false;        // true for the tick a ground jump starts
    this.fallDistance = 0;      // accumulated airborne drop (blocks)
    this.onLand = null;         // callback(fallDistance) — main.js fall damage
    this.hBlocked = false;      // horizontal contact during the last move
  }

  _waterAt(x, y, z) {
    if (typeof this.world.getBlock !== 'function') return false; // dry stubs
    return isWater(this.world.getBlock(Math.floor(x), Math.floor(y), Math.floor(z)));
  }

  // input: {x, z} world-space wish direction (already yaw-rotated by the
  // controller), {jump, sprint} booleans. Horizontal velocity is set directly
  // (snappy, Minecraft-like); only Y is integrated.
  update(dt, input = {}) {
    const feetWater = this._waterAt(this.pos.x, this.pos.y + 0.1, this.pos.z);
    this.feetInWater = feetWater;
    this.headInWater = this._waterAt(this.pos.x, this.pos.y + EYE_HEIGHT, this.pos.z);

    const wasGround = this.onGround;
    const wasBlocked = this.hBlocked;
    this.hBlocked = false;
    this.jumped = false;

    const speed = feetWater ? SWIM_SPEED : (input.sprint ? SPRINT_SPEED : WALK_SPEED);
    this.vel.x = (input.x || 0) * speed;
    this.vel.z = (input.z || 0) * speed;

    if (feetWater) {
      // Swim: Space thrusts up, weak gravity sinks; both clamped.
      if (input.jump) this.vel.y += SWIM_THRUST * dt;
      this.vel.y -= WATER_GRAVITY * dt;
      const riseCap = input.jump && wasBlocked ? SWIM_CLIMB : SWIM_RISE;
      this.vel.y = clamp(this.vel.y, WATER_SINK, riseCap);
    } else {
      if (input.jump && this.onGround) {
        this.vel.y = JUMP_VEL;
        this.onGround = false;
        this.jumped = true;
      }
      this.vel.y = Math.max(this.vel.y - GRAVITY * dt, TERMINAL);
    }

    const dy = this.vel.y * dt; // pre-integration, for fall tracking
    const res = moveBody(this.world, this.pos, this.vel, dt, PLAYER_WIDTH / 2, PLAYER_HEIGHT, MAX_DELTA);
    this.onGround = res.onGround;
    if (res.hBlocked) this.hBlocked = true;

    // Fall tracking: water cancels the fall (splash); landing reports the
    // accumulated distance once.
    if (feetWater) {
      this.fallDistance = 0;
    } else {
      if (!wasGround && dy < 0) this.fallDistance += -dy;
      if (this.onGround) {
        if (!wasGround && this.fallDistance > 0 && this.onLand) this.onLand(this.fallDistance);
        this.fallDistance = 0;
      }
    }
  }
}
