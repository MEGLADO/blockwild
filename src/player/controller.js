// player/controller.js — pointer-lock look + input, walk/fly modes.
// Look state (yaw/pitch) and key tracking are shared; walk mode drives
// player/physics.js, fly mode moves a free eye position (M1 behavior).
// F toggles modes. When pointer lock is released the game is paused:
// update() is a no-op and main.js stops breaking/placing too.

import { PlayerPhysics, EYE_HEIGHT } from './physics.js';

const FLY_SPEED = 20;       // blocks/s
const FLY_SPRINT_MULT = 3;  // Shift in fly mode
const SENSITIVITY = 0.0025; // rad per mouse px
const PITCH_LIMIT = Math.PI / 2 - 0.01;

export class Controller {
  constructor(dom, physics) {
    this.dom = dom;
    this.physics = physics;
    this.yaw = 0;
    this.pitch = 0;
    this.keys = new Set();
    this.locked = false;
    this.mode = 'walk'; // 'walk' | 'fly'
    // Eye position used in fly mode; kept in sync while walking.
    this.flyPos = { x: physics.pos.x, y: physics.pos.y + EYE_HEIGHT, z: physics.pos.z };
    this.onLockChange = null; // callback(locked) — main.js toggles the HUD hint

    dom.addEventListener('click', () => {
      if (this.locked) return;
      // Chrome returns a promise that rejects when the request is refused
      // (no gesture, too soon after an exit); log it instead of leaking an
      // unhandled rejection.
      const p = dom.requestPointerLock();
      if (p && typeof p.catch === 'function') {
        p.catch((e) => console.warn('pointer lock refused', e));
      }
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === dom;
      if (!this.locked) this.keys.clear();
      // Chrome fires one spurious large movement event right after lock —
      // skip it (see MAX_MOVE).
      this.skipNextMove = this.locked;
      if (this.onLockChange) this.onLockChange(this.locked);
    });
    // Chromium pointer-lock quirk: occasional movementX/Y spikes of hundreds
    // of px cause view snapping. Real per-event deltas rarely exceed ~150px,
    // so discard anything larger.
    const MAX_MOVE = 200;
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      if (this.skipNextMove) { this.skipNextMove = false; return; }
      if (Math.abs(e.movementX) > MAX_MOVE || Math.abs(e.movementY) > MAX_MOVE) return;
      this.yaw -= e.movementX * SENSITIVITY;
      this.pitch -= e.movementY * SENSITIVITY;
      this.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.pitch));
    });
    document.addEventListener('keydown', (e) => {
      if (e.code === 'KeyF' && this.locked) this.toggleMode();
      this.keys.add(e.code);
    });
    document.addEventListener('keyup', (e) => this.keys.delete(e.code));
  }

  toggleMode() {
    if (this.mode === 'walk') {
      this.mode = 'fly';
      this.flyPos = this.eyePos();
      this.physics.vel.x = 0; this.physics.vel.y = 0; this.physics.vel.z = 0;
    } else {
      this.mode = 'walk';
      this.physics.pos.x = this.flyPos.x;
      this.physics.pos.y = this.flyPos.y - EYE_HEIGHT;
      this.physics.pos.z = this.flyPos.z;
      this.physics.vel.x = 0; this.physics.vel.y = 0; this.physics.vel.z = 0;
    }
  }

  // Camera position: feet + eye height (walk) or the free fly position.
  eyePos() {
    if (this.mode === 'fly') return { ...this.flyPos };
    const p = this.physics.pos;
    return { x: p.x, y: p.y + EYE_HEIGHT, z: p.z };
  }

  // Feet position (drop magnet anchor): matches eyePos origin in both modes.
  feetPos() {
    if (this.mode === 'fly') {
      return { x: this.flyPos.x, y: this.flyPos.y - EYE_HEIGHT, z: this.flyPos.z };
    }
    return this.physics.pos;
  }

  // Unit look direction (for the interaction raycast).
  lookDir() {
    const cp = Math.cos(this.pitch);
    return {
      x: -Math.sin(this.yaw) * cp,
      y: Math.sin(this.pitch),
      z: -Math.cos(this.yaw) * cp,
    };
  }

  update(dt) {
    if (!this.locked) return; // paused while unlocked
    const k = this.keys;
    const f = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0);
    const r = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    const sprint = k.has('ShiftLeft') || k.has('ShiftRight');
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);

    if (this.mode === 'walk') {
      let wx = (-sin) * f + cos * r;
      let wz = (-cos) * f + (-sin) * r;
      const len = Math.hypot(wx, wz);
      if (len > 1) { wx /= len; wz /= len; }
      this.physics.update(dt, { x: wx, z: wz, jump: k.has('Space'), sprint });
      const e = this.eyePos();
      this.flyPos = e; // stay in sync for a later F toggle
    } else {
      let vx = (-sin) * f + cos * r;
      let vz = (-cos) * f + (-sin) * r;
      const len = Math.hypot(vx, vz);
      if (len > 1) { vx /= len; vz /= len; }
      const up = (k.has('Space') ? 1 : 0) - (k.has('KeyC') ? 1 : 0);
      const speed = FLY_SPEED * (sprint ? FLY_SPRINT_MULT : 1);
      this.flyPos.x += vx * speed * dt;
      this.flyPos.z += vz * speed * dt;
      this.flyPos.y += up * speed * dt;
    }
  }
}
