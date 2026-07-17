// render/mobrenderer.js — three.js mob + arrow meshes. Browser-only.
// One THREE.Group of colored Lambert boxes per mob (<=8 parts), shared
// geometries/materials/face-textures per type, procedural 8x8 face canvas on
// the head's +z face (mobs face +z at yaw 0; mobs.js sets yaw = atan2(dx,dz)).
// Walk anim: leg/arm groups swing with sin(age*8); hit flash swaps to a shared
// red material for 0.15s; blaster fuse pulses white; death tips the group on
// its side and fades (per-mob cloned materials only while dying).

import * as THREE from 'three';

const X_AXIS = new THREE.Vector3(1, 0, 0);

// [bodyColor, headColor, eyeColor] per type.
const COLORS = {
  shambler: [0x3f6d33, 0x4a7a3a, 0x101408],
  bowman: [0xc8c8c0, 0xd8d8d0, 0x141414],
  crawler: [0x1c1c1c, 0x242424, 0xd42313],
  blaster: [0x2f5d25, 0x3e7a2e, 0x0e140a],
  pig: [0xe89aa4, 0xefaab3, 0x201010],
  cow: [0x6b4a2f, 0x7a5638, 0x181008],
  chicken: [0xecece4, 0xf4f4ec, 0x141414],
  sheep: [0xdcdcd4, 0xc8c0b4, 0x181818],
};

export class MobRenderer {
  constructor(scene) {
    this.scene = scene;
    this.map = new Map();       // mob -> group
    this.arrowMap = new Map();  // arrow -> mesh
    this.geoCache = new Map();
    this.matCache = new Map();
    this.texCache = new Map();
    this.flashMat = new THREE.MeshLambertMaterial({ color: 0xff3030 });
    this.fuseMat = new THREE.MeshLambertMaterial({ color: 0xf2f2f2 });
    this.arrowGeo = new THREE.BoxGeometry(0.5, 0.05, 0.05);
    this.arrowMat = new THREE.MeshLambertMaterial({ color: 0x8a6a3c });
    this._v = new THREE.Vector3();
  }

  _geo(w, h, d) {
    const k = `${w},${h},${d}`;
    let g = this.geoCache.get(k);
    if (!g) { g = new THREE.BoxGeometry(w, h, d); this.geoCache.set(k, g); }
    return g;
  }

  _mat(color) {
    let m = this.matCache.get(color);
    if (!m) { m = new THREE.MeshLambertMaterial({ color }); this.matCache.set(color, m); }
    return m;
  }

  _faceMat(type) {
    let m = this.texCache.get(type);
    if (m) return m;
    const [body, head, eyes] = COLORS[type];
    const c = document.createElement('canvas');
    c.width = c.height = 8;
    const g = c.getContext('2d');
    const hex = (n) => '#' + n.toString(16).padStart(6, '0');
    g.fillStyle = hex(head);
    g.fillRect(0, 0, 8, 8);
    g.fillStyle = hex(eyes);
    g.fillRect(1, 3, 2, 2);
    g.fillRect(5, 3, 2, 2);
    if (type === 'blaster') g.fillRect(3, 5, 2, 3); // frown
    const tex = new THREE.CanvasTexture(c);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    m = new THREE.MeshLambertMaterial({ map: tex });
    this.texCache.set(type, m);
    return m;
  }

  // A box part; opts.leg/opts.arm = swing phase, opts.head = use face texture.
  _box(group, type, [w, h, d], [x, y, z], color, opts = {}) {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, z);
    let material = this._mat(color);
    if (opts.head) {
      const m = material;
      material = [m, m, m, m, this._faceMat(type), m]; // +z face
    }
    const mesh = new THREE.Mesh(this._geo(w, h, d), material);
    if (opts.leg !== undefined || opts.arm !== undefined) {
      mesh.position.y = -h / 2; // pivot at the top for swinging
    }
    pivot.add(mesh);
    group.add(pivot);
    const rec = {
      pivot, mesh,
      phase: opts.leg ?? opts.arm ?? null,
      baseMat: Array.isArray(material) ? material[0] : material,
    };
    group.userData.parts.push(rec);
    return rec;
  }

  _build(mob) {
    const type = mob.type;
    const [body, head] = COLORS[type];
    const g = new THREE.Group();
    g.userData.parts = [];
    g.userData.cloned = false;
    const B = (s, p, c, o) => this._box(g, type, s, p, c, o);

    switch (type) {
      case 'shambler':
      case 'bowman': {
        B([0.5, 0.5, 0.5], [0, 1.45, 0], head, { head: true });
        B([0.55, 0.7, 0.3], [0, 1.05, 0], body);
        B([0.2, 0.65, 0.2], [-0.4, 1.35, 0], body, { arm: 0 });
        B([0.2, 0.65, 0.2], [0.4, 1.35, 0], body, { arm: Math.PI });
        B([0.22, 0.7, 0.22], [-0.14, 0.7, 0], body, { leg: 0 });
        B([0.22, 0.7, 0.22], [0.14, 0.7, 0], body, { leg: Math.PI });
        break;
      }
      case 'crawler': {
        B([1.0, 0.35, 1.2], [0, 0.45, 0], body);
        B([0.5, 0.35, 0.4], [0, 0.5, 0.75], head, { head: true });
        for (const [x, z, ph] of [[-0.75, 0.35, 0], [-0.75, -0.35, Math.PI], [0.75, 0.35, Math.PI], [0.75, -0.35, 0]]) {
          B([0.5, 0.3, 0.14], [x, 0.42, z], body, { leg: ph });
        }
        break;
      }
      case 'blaster': {
        B([0.45, 0.45, 0.45], [0, 1.25, 0], head, { head: true });
        B([0.5, 0.75, 0.4], [0, 0.85, 0], body);
        B([0.45, 0.45, 0.2], [0, 0.45, 0.12], 0x274d1e, { leg: 0 });
        B([0.45, 0.45, 0.2], [0, 0.45, -0.12], 0x274d1e, { leg: Math.PI });
        break;
      }
      case 'pig': {
        B([0.8, 0.7, 1.1], [0, 0.75, 0], body);
        B([0.45, 0.45, 0.4], [0, 0.9, 0.75], head, { head: true });
        B([0.18, 0.14, 0.08], [0, 0.82, 0.98], 0xd4788a);
        for (const [x, z, ph] of [[-0.25, 0.4, 0], [0.25, 0.4, Math.PI], [-0.25, -0.4, Math.PI], [0.25, -0.4, 0]]) {
          B([0.2, 0.4, 0.2], [x, 0.4, z], body, { leg: ph });
        }
        break;
      }
      case 'cow': {
        B([0.9, 0.8, 1.3], [0, 0.95, 0], body);
        B([0.5, 0.5, 0.45], [0, 1.25, 0.85], 0xe8e8e0, { head: true });
        for (const [x, z, ph] of [[-0.28, 0.45, 0], [0.28, 0.45, Math.PI], [-0.28, -0.45, Math.PI], [0.28, -0.45, 0]]) {
          B([0.25, 0.55, 0.25], [x, 0.55, z], 0x4a3120, { leg: ph });
        }
        break;
      }
      case 'chicken': {
        B([0.4, 0.4, 0.5], [0, 0.45, 0], body);
        B([0.25, 0.25, 0.25], [0, 0.72, 0.3], head, { head: true });
        B([0.1, 0.08, 0.12], [0, 0.66, 0.45], 0xe8a020);
        B([0.06, 0.25, 0.06], [-0.08, 0.25, 0], 0xe8a020, { leg: 0 });
        B([0.06, 0.25, 0.06], [0.08, 0.25, 0], 0xe8a020, { leg: Math.PI });
        break;
      }
      case 'sheep': {
        B([0.95, 0.85, 1.25], [0, 0.9, 0], body);
        B([0.4, 0.4, 0.35], [0, 1.05, 0.8], head, { head: true });
        for (const [x, z, ph] of [[-0.28, 0.42, 0], [0.28, 0.42, Math.PI], [-0.28, -0.42, Math.PI], [0.28, -0.42, 0]]) {
          B([0.22, 0.5, 0.22], [x, 0.5, z], 0xb8b0a4, { leg: ph });
        }
        break;
      }
    }
    return g;
  }

  sync(mobs, dt) {
    for (const [m, g] of this.map) {
      if (!mobs.includes(m)) {
        this.scene.remove(g);
        if (g.userData.cloned) for (const p of g.userData.parts) p.mesh.material.dispose();
        this.map.delete(m);
      }
    }
    for (const m of mobs) {
      let g = this.map.get(m);
      if (!g) {
        g = this._build(m);
        this.map.set(m, g);
        this.scene.add(g);
      }
      g.position.set(m.pos.x, m.pos.y, m.pos.z);
      g.rotation.y = m.yaw;

      const moving = Math.hypot(m.vel.x, m.vel.z) > 0.2;
      const swing = Math.sin(m.age * 8) * (moving ? 0.5 : 0.05);
      for (const p of g.userData.parts) {
        if (p.phase !== null) p.pivot.rotation.x = swing * (p.phase === 0 ? 1 : -1);
      }

      // Hit flash / fuse pulse: swap to shared flash materials and back.
      const flash = m.hitFlash > 0;
      const fuse = m.def.explodes && m.fuse >= 0 && Math.sin(m.age * 30) > 0;
      for (const p of g.userData.parts) {
        if (g.userData.dying) continue; // cloned fade materials stay
        if (Array.isArray(p.mesh.material)) {
          p.mesh.material.forEach((mm, i) => {
            if (i === 4) return; // keep the face
            p.mesh.material[i] = flash ? this.flashMat : fuse ? this.fuseMat : p.baseMat;
          });
        } else {
          p.mesh.material = flash ? this.flashMat : fuse ? this.fuseMat : p.baseMat;
        }
      }

      // Death: tip over and fade (clone materials once so opacity is per-mob).
      if (m.dead) {
        if (!g.userData.dying) {
          g.userData.dying = true;
          for (const p of g.userData.parts) {
            p.mesh.material = (Array.isArray(p.mesh.material) ? p.mesh.material[0] : p.mesh.material).clone();
            p.mesh.material.transparent = true;
          }
        }
        g.rotation.z = Math.min(1, m.deathTime / 0.4) * (Math.PI / 2);
        const o = Math.max(0, 1 - m.deathTime / 0.8);
        for (const p of g.userData.parts) p.mesh.material.opacity = o;
      }
    }
  }

  syncArrows(arrows) {
    for (const [a, m] of this.arrowMap) {
      if (!arrows.includes(a)) {
        this.scene.remove(m);
        this.arrowMap.delete(a);
      }
    }
    for (const a of arrows) {
      let m = this.arrowMap.get(a);
      if (!m) {
        m = new THREE.Mesh(this.arrowGeo, this.arrowMat);
        this.arrowMap.set(a, m);
        this.scene.add(m);
      }
      m.position.set(a.pos.x, a.pos.y, a.pos.z);
      this._v.set(a.vel.x, a.vel.y, a.vel.z).normalize();
      m.quaternion.setFromUnitVectors(X_AXIS, this._v);
    }
  }
}
