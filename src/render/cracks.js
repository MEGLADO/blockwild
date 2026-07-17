// render/cracks.js — 6 procedural crack-stage textures. Browser-only.
// Progressive jagged dark cracks on transparent background; interaction.js
// break progress picks the stage. All stages seeded independently (cracks
// "heal" between targets anyway since progress resets on retarget).

import * as THREE from 'three';
import { mulberry32 } from '../core/rng.js';
import { SEED } from '../core/config.js';

const TILE = 16;

export function buildCrackTextures() {
  const textures = [];
  for (let stage = 0; stage < 6; stage++) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = TILE;
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, TILE, TILE);
    const rng = mulberry32(SEED ^ (0xccac + stage * 0x1f));
    g.strokeStyle = 'rgba(15, 10, 5, 0.85)';
    g.lineWidth = 1;
    const lines = 2 + stage * 2; // denser every stage
    for (let i = 0; i < lines; i++) {
      let x = TILE / 2 + (rng() - 0.5) * 8;
      let y = TILE / 2 + (rng() - 0.5) * 8;
      g.beginPath();
      g.moveTo(x, y);
      const segs = 3 + ((rng() * 3) | 0);
      for (let s = 0; s < segs; s++) {
        x += (rng() - 0.5) * 7;
        y += (rng() - 0.5) * 7;
        g.lineTo(x, y);
      }
      g.stroke();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    textures.push(tex);
  }
  return textures;
}
