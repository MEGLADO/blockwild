// render/sky.js — day/night sky visuals. Browser-only (three + canvas).
// Owns: scene.background + fog color (lerped through elevation keyframes),
// sun/moon billboards, a star dome, and the scene's directional + hemisphere
// lights. The sky group is re-positioned at the camera every frame so the
// sun/moon/stars sit at infinite distance. No shadow maps — the mesher's
// baked vertex light (world/mesher.js) does the lighting work; these lights
// only modulate it. Cycle math lives in world/daycycle.js.

import * as THREE from 'three';
import { mulberry32 } from '../core/rng.js';
import { SEED } from '../core/config.js';
import { DAY_LEN, SKY_MIN, sunElevation, skyFactor } from '../world/daycycle.js';

const SKY_RADIUS = 400;   // sun/moon billboard distance
const STAR_RADIUS = 450;  // star dome shell
const STAR_COUNT = 800;

const C_NOON = new THREE.Color(0x7fb5e8);
const C_DAYLOW = new THREE.Color(0xa9c6e8);
const C_DUSK = new THREE.Color(0xe8a35c);
const C_DAWN = new THREE.Color(0xe8a0b4);
const C_NIGHT = new THREE.Color(0x0a0e1a);
const C_SUN_DAY = new THREE.Color(0xfff4e0);
const C_MOON = new THREE.Color(0x8aa8ff);

function smooth(u) { u = Math.min(1, Math.max(0, u)); return u * u * (3 - 2 * u); }

// Radial-gradient disc texture for the sun/moon billboards.
function discTexture(stops) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [at, color] of stops) grad.addColorStop(at, color);
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class Sky {
  constructor(scene) {
    this.scene = scene;
    if (!scene.background || !scene.background.isColor) scene.background = new THREE.Color();
    this.bg = scene.background;
    this._col = new THREE.Color();   // lerp scratch

    this.sun = new THREE.Sprite(new THREE.SpriteMaterial({
      map: discTexture([[0, 'rgba(255,248,214,1)'], [0.35, 'rgba(255,224,120,0.95)'], [1, 'rgba(255,190,60,0)']]),
      transparent: true, fog: false, depthWrite: false,
    }));
    this.sun.scale.set(40, 40, 1);
    this.moon = new THREE.Sprite(new THREE.SpriteMaterial({
      map: discTexture([[0, 'rgba(232,238,255,1)'], [0.55, 'rgba(200,212,244,0.9)'], [1, 'rgba(180,195,235,0)']]),
      transparent: true, fog: false, depthWrite: false,
    }));
    this.moon.scale.set(26, 26, 1);

    // Star dome: seeded random points on the upper shell; opacity = night factor.
    const rng = mulberry32(SEED ^ 0x57a55);
    const pos = new Float32Array(STAR_COUNT * 3);
    for (let i = 0; i < STAR_COUNT; i++) {
      const y = rng();                 // 0..1 -> dome (never below horizon)
      const theta = rng() * Math.PI * 2;
      const r = Math.sqrt(1 - y * y) * STAR_RADIUS;
      pos[i * 3] = r * Math.cos(theta);
      pos[i * 3 + 1] = y * STAR_RADIUS;
      pos[i * 3 + 2] = r * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.stars = new THREE.Points(starGeo, new THREE.PointsMaterial({
      color: 0xdfe6ff, size: 1.5, sizeAttenuation: false,
      transparent: true, opacity: 0, fog: false, depthWrite: false,
    }));

    this.group = new THREE.Group();
    this.group.add(this.sun, this.moon, this.stars);
    scene.add(this.group);

    this.hemi = new THREE.HemisphereLight(0xcfe5ff, 0x8a7a5a, 0.8);
    this.dir = new THREE.DirectionalLight(0xfff4e0, 1.0);
    scene.add(this.hemi, this.dir);

    this._sunDir = new THREE.Vector3();
  }

  update(camera, t) {
    const elev = sunElevation(t);
    const dayFactor = (skyFactor(t) - SKY_MIN) / (1 - SKY_MIN);
    const rising = Math.cos(Math.PI * t / DAY_LEN) > 0; // morning side of the cycle

    // Background + fog follow elevation keyframes (dawn pink / dusk orange
    // near the horizon, blue by day, near-black at night).
    const col = this._col;
    const horizon = rising ? C_DAWN : C_DUSK;
    if (elev >= 0) {
      if (elev < 0.25) col.lerpColors(horizon, C_DAYLOW, smooth(elev / 0.25));
      else col.lerpColors(C_DAYLOW, C_NOON, smooth((elev - 0.25) / 0.45));
    } else {
      col.lerpColors(horizon, C_NIGHT, smooth(-elev / 0.25));
    }
    this.bg.copy(col);
    if (this.scene.fog) this.scene.fog.color.copy(col); // update, don't recreate

    // Sun/moon billboards ride the dome, opposite phases; they fade out below
    // the horizon (terrain also occludes them via depthTest).
    const a = Math.PI * t / DAY_LEN;
    const sd = this._sunDir.set(Math.cos(a), Math.sin(a), 0.18).normalize();
    this.sun.position.copy(sd).multiplyScalar(SKY_RADIUS);
    this.moon.position.copy(sd).multiplyScalar(-SKY_RADIUS);
    this.sun.material.opacity = Math.min(1, Math.max(0, (elev + 0.02) / 0.06));
    this.moon.material.opacity = Math.min(1, Math.max(0, (-elev + 0.02) / 0.06));
    this.stars.material.opacity = 1 - dayFactor;

    // Sun by day, cool low moonlight at night; direction swaps at the horizon.
    this.dir.position.copy(elev >= 0 ? sd : sd.clone().negate()).multiplyScalar(100);
    this.dir.color.lerpColors(C_MOON, C_SUN_DAY, dayFactor);
    this.dir.intensity = 0.25 + 0.75 * dayFactor;
    this.hemi.intensity = 0.35 + 0.45 * dayFactor;

    // The dome follows the camera so sun/moon/stars never get closer.
    this.group.position.copy(camera.position);
  }
}
