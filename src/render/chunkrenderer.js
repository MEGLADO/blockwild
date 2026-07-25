// render/chunkrenderer.js — turns mesher arrays into three.js meshes. Browser-only.
// One opaque (alphaTest cutout: leaves/glass/torch holes) + one translucent water
// mesh per chunk. Rebuilds are budgeted per frame; main.js sets skyFactor here
// (quantized day/night bucket) and dirties all chunks when the bucket changes, so
// day/night rebakes spread across frames through this same budget.
// M7 perf hooks: pooling, frustum tweaks.

import * as THREE from 'three';
import { CHUNK_X, CHUNK_Z } from '../core/config.js';
import { meshChunk } from '../world/mesher.js';
import { reportErrorOnce } from '../core/errors.js';

const REBUILD_BUDGET = 4;

export class ChunkRenderer {
  constructor(scene, atlas, world) {
    this.scene = scene;
    this.atlas = atlas;
    this.world = world;
    this.skyFactor = 1; // quantized day/night bucket, set by main.js
    this.meshes = new Map(); // chunk -> { opaqueMesh, waterMesh }
    this.opaqueMat = new THREE.MeshLambertMaterial({
      map: atlas.texture, vertexColors: true, alphaTest: 0.5, side: THREE.FrontSide,
    });
    this.waterMat = new THREE.MeshLambertMaterial({
      map: atlas.texture, vertexColors: true, transparent: true, opacity: 0.75,
      depthWrite: false, side: THREE.DoubleSide,
    });
  }

  // Rebuild dirty chunks, capped per call. New chunks arrive via addChunk.
  update() {
    let budget = REBUILD_BUDGET;
    for (const chunk of this.world.chunks.values()) {
      if (budget <= 0) break;
      if (chunk.dirty) { this.build(chunk); budget--; }
    }
  }

  addChunk(chunk) { this.build(chunk); }

  build(chunk) {
    let data;
    try {
      data = meshChunk(chunk, this.world, this.atlas.uv, this.skyFactor);
    } catch (e) {
      // Skip this chunk to keep the frame loop alive; it stays unmeshed (a
      // hole in the world) so the player is told once that something is wrong.
      console.error('meshing failed for chunk', chunk.cx, chunk.cz, e);
      reportErrorOnce('mesh', 'chunk meshing', e,
        'Some chunks failed to render — see console');
      chunk.dirty = false;
      return;
    }
    const entry = this.meshes.get(chunk) || { opaqueMesh: null, waterMesh: null };
    entry.opaqueMesh = this._replace(entry.opaqueMesh, data.opaque, this.opaqueMat, chunk);
    entry.waterMesh = this._replace(entry.waterMesh, data.water, this.waterMat, chunk);
    this.meshes.set(chunk, entry);
    chunk.dirty = false;
  }

  removeChunk(chunk) {
    const entry = this.meshes.get(chunk);
    if (!entry) return;
    for (const m of [entry.opaqueMesh, entry.waterMesh]) {
      if (m) { this.scene.remove(m); m.geometry.dispose(); }
    }
    this.meshes.delete(chunk);
  }

  _replace(oldMesh, arrays, material, chunk) {
    if (oldMesh) {
      this.scene.remove(oldMesh);
      oldMesh.geometry.dispose();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(arrays.positions), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(arrays.normals), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(arrays.uvs), 2));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(arrays.colors), 3));
    geo.setIndex(arrays.indices); // three picks Uint32 automatically when needed
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(chunk.cx * CHUNK_X, 0, chunk.cz * CHUNK_Z);
    this.scene.add(mesh);
    return mesh;
  }
}
