// render/droprenderer.js — three meshes for drop entities. Browser-only.
// One small spinning/bobbing cube per drop; UVs remapped to the block's side
// tile. Drop counts are low, so geometry is built per drop (no pooling yet —
// that's the M7 perf hook).

import * as THREE from 'three';
import { BLOCKS } from '../world/blocks.js';
import { getItem } from '../gameplay/items.js';

export class DropRenderer {
  constructor(scene, atlas) {
    this.scene = scene;
    this.atlas = atlas;
    this.map = new Map(); // drop entity -> mesh
    this.material = new THREE.MeshLambertMaterial({ map: atlas.texture });
  }

  sync(drops, dt) {
    for (const [d, m] of this.map) {
      if (!drops.includes(d)) {
        this.scene.remove(m);
        m.geometry.dispose();
        this.map.delete(d);
      }
    }
    for (const d of drops) {
      let m = this.map.get(d);
      if (!m) {
        m = this._makeMesh(d.slot);
        this.map.set(d, m);
        this.scene.add(m);
      }
      m.position.set(d.pos.x, d.pos.y + Math.sin(d.age * 3) * 0.05, d.pos.z);
      m.rotation.y += dt * 1.5;
    }
  }

  _makeMesh(slot) {
    // Blocks use their side tile; items (coal, gems, tools...) their sprite.
    const tile = slot.kind === 'block' ? BLOCKS[slot.id].tex.side : getItem(slot.id).tile;
    const rect = this.atlas.uv[tile] || [0, 0, 1, 1];
    const [u0, v0, u1, v1] = rect; // v0 = tile top in texture space
    const geo = new THREE.BoxGeometry(0.3, 0.3, 0.3);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      // BoxGeometry v=1 is the face top -> sample the tile top (v0).
      uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v1 + uv.getY(i) * (v0 - v1));
    }
    return new THREE.Mesh(geo, this.material);
  }
}
