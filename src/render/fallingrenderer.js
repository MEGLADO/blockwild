// render/fallingrenderer.js — three meshes for falling sand/gravel entities.
// Browser-only. Same pattern as droprenderer.js but full-size 1x1x1 blocks,
// no spin/bob. Counts are low (chain collapses settle in seconds), so geometry
// is built per entity (no pooling yet — M7 perf hook).

import * as THREE from 'three';
import { BLOCKS } from '../world/blocks.js';

export class FallingRenderer {
  constructor(scene, atlas) {
    this.scene = scene;
    this.atlas = atlas;
    this.map = new Map(); // falling entity -> mesh
    this.material = new THREE.MeshLambertMaterial({ map: atlas.texture });
  }

  sync(list) {
    for (const [e, m] of this.map) {
      if (!list.includes(e)) {
        this.scene.remove(m);
        m.geometry.dispose();
        this.map.delete(e);
      }
    }
    for (const e of list) {
      let m = this.map.get(e);
      if (!m) {
        m = this._makeMesh(e.block);
        this.map.set(e, m);
        this.scene.add(m);
      }
      // pos.y is the cube bottom; mesh origin is the cube center.
      m.position.set(e.pos.x, e.pos.y + 0.5, e.pos.z);
    }
  }

  _makeMesh(blockId) {
    const def = BLOCKS[blockId];
    const rect = this.atlas.uv[def.tex.side] || [0, 0, 1, 1];
    const [u0, v0, u1, v1] = rect; // v0 = tile top in texture space
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      // BoxGeometry v=1 is the face top -> sample the tile top (v0).
      uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v1 + uv.getY(i) * (v0 - v1));
    }
    return new THREE.Mesh(geo, this.material);
  }
}
