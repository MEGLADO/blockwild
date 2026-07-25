// main.js — boot + game loop. Browser entry point (import map: "three").
// M7: the game boots into the TITLE screen; bootGame(seed, save) runs on
// Play/Continue (Save & Quit persists then reloads back to title). Esc opens
// the pause menu (render distance, volume, mute, peaceful) while playing.
// bootGame wires: world streaming, walk/fly controller, break/place/attack,
// drops, inventory + HUD + screens, day/night cycle, survival stats, mobs,
// furnaces, waterflow, falling blocks, sfx events, autosave (30s + on hide).
// All pointer input is gated on pointer lock — while unlocked the game is
// paused (physics + breaking stop, rendering continues).

import * as THREE from 'three';
import { RENDER_DISTANCE } from './core/config.js';
import { BLOCK, BLOCKS } from './world/blocks.js';
import { buildAtlas } from './render/atlas.js';
import { World } from './world/world.js';
import { ChunkRenderer } from './render/chunkrenderer.js';
import { heightAt, biomeAt, setWorldSeed } from './world/worldgen.js';
import { PlayerPhysics } from './player/physics.js';
import { Controller } from './player/controller.js';
import { Inventory } from './gameplay/inventory.js';
import { Drops } from './gameplay/drops.js';
import { Interaction } from './gameplay/interaction.js';
import { PlayerStats } from './gameplay/stats.js';
import { PlayerXP } from './gameplay/xp.js';
import { FurnaceManager } from './gameplay/furnace.js';
import { FallingBlocks } from './gameplay/fallingblocks.js';
import { attackDamage, pickMobTarget } from './gameplay/combat.js';
import { WaterFlow } from './world/waterflow.js';
import { MobManager } from './entities/mobs.js';
import { collectSave, applySave, writeSave, readSave, clearSave, hasSave } from './world/save.js';
import { buildCrackTextures } from './render/cracks.js';
import { DropRenderer } from './render/droprenderer.js';
import { FallingRenderer } from './render/fallingrenderer.js';
import { MobRenderer } from './render/mobrenderer.js';
import { Sky } from './render/sky.js';
import { HUD } from './ui/hud.js';
import { DeathScreen } from './ui/deathscreen.js';
import { Screens } from './ui/inventory.js';
import { TitleScreen } from './ui/title.js';
import { PauseMenu } from './ui/menus.js';
import { DebugOverlay } from './ui/debug.js';
import { Toast } from './ui/toast.js';
import { reportError, setErrorSink, installGlobalErrorHandlers } from './core/errors.js';
import { SFX } from './audio/sfx.js';
import {
  CYCLE_LEN, sunElevation, skyFactor, bucket, isNight, clockHHMM,
} from './world/daycycle.js';

const canvas = document.getElementById('game');
const hintEl = document.getElementById('hint');

// Error plumbing first: everything below can report through it.
const toast = new Toast();
setErrorSink((message) => toast.show(message));
installGlobalErrorHandlers();

// requestPointerLock rejects (Chrome) when the browser refuses the request —
// e.g. no user gesture, or too soon after an exit. Nothing to recover, but the
// rejection must not surface as an unhandled one.
function lockPointer() {
  const p = canvas.requestPointerLock();
  if (p && typeof p.catch === 'function') {
    p.catch((e) => console.warn('pointer lock refused', e));
  }
}

const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(
  75, window.innerWidth / window.innerHeight, 0.1, 1000);
camera.rotation.order = 'YXZ';
camera.position.set(8.5, 60, 8.5); // something sane behind the title screen
camera.rotation.set(-0.5, 0.6, 0);

// Title flow: Play clears the old save and starts fresh; Continue loads it.
const title = new TitleScreen();
const sfx = new SFX();
title.onPlay = (seed) => {
  // clearSave reports its own failures; a stale save must not block a new game.
  clearSave().finally(() => bootGame(seed, null));
};
title.onContinue = () => {
  readSave().then((save) => {
    if (save) bootGame(save.meta.seed, save);
    else bootGame(Number(title.seedInput.value) || 1337, null); // save vanished
  }, (e) => {
    reportError('continue', e, 'Could not load the save — starting a new world');
    bootGame(Number(title.seedInput.value) || 1337, null);
  });
};
// A rejection here used to leave the title screen hidden forever (black page).
hasSave().then(
  (ok) => title.show(ok),
  (e) => { reportError('save probe', e, 'Could not check for a saved world'); title.show(false); },
);

// Slow title-screen backdrop spin while no game is running.
let gameStarted = false;
renderer.setAnimationLoop(() => {
  if (!gameStarted) {
    camera.rotation.y += 0.0004;
    renderer.render(scene, camera);
  }
});

function bootGame(seed, save) {
  gameStarted = true;
  setWorldSeed(seed); // before buildAtlas + World: tiles and terrain follow it
  title.hide();

  scene.fog = new THREE.Fog(0x87ceeb, 0.6 * RENDER_DISTANCE * 16, 0.9 * RENDER_DISTANCE * 16);
  const sky = new Sky(scene);

  const atlas = buildAtlas();
  const world = new World();
  const chunkRenderer = new ChunkRenderer(scene, atlas, world);
  world.onChunkReady = (chunk) => chunkRenderer.addChunk(chunk);
  world.onChunkUnload = (chunk) => chunkRenderer.removeChunk(chunk);

  // Player: spawn standing on the surface at the world spawn column.
  const spawn = { x: 8.5, y: heightAt(8, 8) + 1, z: 8.5 };
  const physics = new PlayerPhysics(world, spawn);
  const controller = new Controller(canvas, physics);

  const hotbar = new Inventory();
  const drops = new Drops(world);
  const stats = new PlayerStats();
  const xp = new PlayerXP();
  const interaction = new Interaction(world, hotbar, drops, physics, stats);
  const falling = new FallingBlocks(world, drops);
  const waterFlow = new WaterFlow(world);
  const furnaces = new FurnaceManager(world, drops);
  const dropRenderer = new DropRenderer(scene, atlas);
  const fallingRenderer = new FallingRenderer(scene, atlas);
  const hud = new HUD(hotbar, stats, xp);
  const deathScreen = new DeathScreen();
  const screens = new Screens({
    inventory: hotbar, furnaces, xp, drops,
    getPlayerPos: () => controller.feetPos(),
  });
  const debug = new DebugOverlay();
  const pauseMenu = new PauseMenu();

  // M6 mobs: manager owns AI/spawning/projectiles; renderer draws the list.
  const mobs = new MobManager(world);
  mobs.drops = drops;
  mobs.xp = xp;
  mobs.onPlayerDamage = (n, cause) => stats.damage(n, cause);
  const mobRenderer = new MobRenderer(scene);
  world.onChunkLit = (chunk) => mobs.onChunkLit(chunk);

  // Block-edit hooks (world.setBlock only — chunk generation never fires these,
  // so worldgen oceans/deserts stay inert until edited near).
  world.onBlockChanged = (x, y, z, prev, next) => {
    falling.onBlockChanged(x, y, z, prev, next);
    waterFlow.onBlockChanged(x, y, z, prev, next);
    furnaces.onBlockChanged(x, y, z, prev, next);
  };
  world.onUpdate = (dt) => waterFlow.update(dt);

  // --- save restore (Continue) ------------------------------------------------
  let worldTime = 60;   // seconds into the day/night cycle (t=0 is sunrise)
  const restored = save ? applySave(world, save) : false;
  if (save && !restored) {
    reportError('save restore', new Error('save failed validation'),
      'Saved world was unreadable — starting a fresh one');
  }
  if (restored) {
    const m = save.meta;
    worldTime = m.worldTime;
    if (m.player && m.player.pos) {
      physics.pos.x = m.player.pos.x;
      physics.pos.y = m.player.pos.y;
      physics.pos.z = m.player.pos.z;
      if (m.player.mode === 'fly') controller.toggleMode();
    }
    if (m.stats) { stats.hp = m.stats.hp; stats.hunger = m.stats.hunger; stats.breath = m.stats.breath; }
    if (m.xp) { xp.points = m.xp.points; xp.level = m.xp.level; }
    if (Array.isArray(m.inventory) && m.inventory.length === hotbar.slots.length) {
      hotbar.slots = m.inventory;
    }
    if (Array.isArray(m.furnaces)) {
      for (const f of m.furnaces) {
        const { key, ...state } = f;
        furnaces.furnaces.set(key, state);
      }
    }
  }

  // Resolves to true only when the world actually reached IndexedDB; writeSave
  // reports the failure itself, so callers only decide what to do about it.
  function doSave() {
    let snapshot;
    try {
      snapshot = collectSave(world, {
        seed, worldTime, player: physics, mode: controller.mode,
        stats, xp, inventory: hotbar, furnaces,
      });
    } catch (e) {
      reportError('save collect', e, 'Saving the world failed — progress may be lost');
      return Promise.resolve(false);
    }
    return writeSave(snapshot);
  }

  // --- sfx event wiring ---------------------------------------------------------
  canvas.addEventListener('mousedown', () => { sfx.ensure(); sfx.startAmbient(); });
  const matOf = (id) => {
    const n = BLOCKS[id].name;
    if (n.includes('sand') || n.includes('gravel') || n === 'snow') return 'sand';
    if (n.includes('dirt') || n === 'grass') return 'dirt';
    if (n.includes('log') || n.includes('planks') || n === 'crafting_table') return 'wood';
    return 'stone';
  };
  interaction.onBreak = (blockId) => {
    const v = BLOCKS[blockId].xp;
    if (v) xp.add(v);
    sfx.breakBlock(matOf(blockId));
  };
  interaction.onPlace = () => sfx.place();
  interaction.onEat = () => sfx.eat();
  interaction.onToolBreak = () => sfx.toolBreak();
  xp.onLevel = () => sfx.levelup();
  stats.onDamage = () => { hud.notifyDamage(); sfx.hurt(); };
  stats.onDeath = (cause) => {
    xp.reset(); // XP orbs on death are M6+
    if (screens.isOpen()) screens.closeScreen();
    deathScreen.show(cause);
    sfx.death();
    document.exitPointerLock();
  };
  mobs.onExplode = () => sfx.explosion();
  mobs.onMobHurt = () => sfx.mobHurt();
  mobs.onShoot = () => sfx.arrow();

  // Fall damage: water landings never reach here (physics resets the distance).
  physics.onLand = (dist) => {
    if (dist > 3) stats.damage(Math.floor(dist - 3), 'fall');
  };

  interaction.onUseBlock = (hit) => {
    if (hit.block === BLOCK.CRAFTING_TABLE) screens.openScreen('table');
    else if (hit.block === BLOCK.FURNACE) screens.openScreen('furnace', [hit.x, hit.y, hit.z]);
  };

  deathScreen.onRespawn = () => {
    stats.respawn(); // full hp/hunger/breath; inventory kept (drop-on-death is M6)
    physics.pos.x = spawn.x; physics.pos.y = spawn.y; physics.pos.z = spawn.z;
    physics.vel.x = 0; physics.vel.y = 0; physics.vel.z = 0;
    physics.fallDistance = 0;
    deathScreen.hide();
    lockPointer();
  };
  screens.onClose = () => {
    if (!stats.dead) lockPointer();
  };

  // Pause menu (Esc during play).
  pauseMenu.onResume = () => {
    pauseMenu.hide();
    lockPointer();
  };
  pauseMenu.onChange = (s) => {
    world.setRenderDistance(s.renderDistance);
    scene.fog.near = 0.6 * s.renderDistance * 16;
    scene.fog.far = 0.9 * s.renderDistance * 16;
    sfx.setVolume(s.volume);
    sfx.setMuted(s.muted);
    mobs.peaceful = s.peaceful;
  };
  // Quitting on a failed save would silently discard the session, so stay in
  // the game (the failure is already on screen) and let the player retry.
  pauseMenu.onSaveQuit = () => {
    doSave().then((ok) => {
      if (ok) location.reload();
      else toast.show('Save failed — staying in the world so nothing is lost');
    });
  };

  // Target highlight + crack overlay.
  const highlight = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002)),
    new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.6 }));
  highlight.visible = false;
  scene.add(highlight);

  const crackTextures = buildCrackTextures();
  const crackMesh = new THREE.Mesh(
    new THREE.BoxGeometry(1.002, 1.002, 1.002),
    new THREE.MeshBasicMaterial({
      map: crackTextures[0], transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1,
    }));
  crackMesh.visible = false;
  scene.add(crackMesh);

  // --- input wiring (everything gated on pointer lock) -------------------------
  controller.onLockChange = (locked) => {
    hintEl.style.display = locked || screens.isOpen() || stats.dead ? 'none' : '';
    if (!locked) {
      // pause: cancel any in-progress break/place; open the pause menu (unless
      // a screen or the death overlay caused the unlock).
      interaction.setBreaking(false);
      interaction.setPlacing(false);
      if (!screens.isOpen() && !stats.dead && !pauseMenu.isOpen()) {
        pauseMenu.show({
          renderDistance: world.renderDistance,
          volume: sfx.volume,
          muted: sfx.muted,
          peaceful: mobs.peaceful,
        });
      }
    } else {
      pauseMenu.hide();
    }
  };

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('mousedown', (e) => {
    if (!controller.locked) return; // first click only locks
    if (e.button === 0) {
      // M6: a click that starts on a mob attacks instead of breaking.
      const mob = pickMobTarget(mobs.list, controller.eyePos(), controller.lookDir());
      if (mob) {
        mobs.damageMob(mob, attackDamage(hotbar.selected()), controller.lookDir(), controller.feetPos());
      } else {
        interaction.setBreaking(true);
      }
    }
    if (e.button === 2) interaction.setPlacing(true);
  });
  document.addEventListener('mouseup', (e) => {
    if (e.button === 0) interaction.setBreaking(false);
    if (e.button === 2) interaction.setPlacing(false);
  });
  document.addEventListener('wheel', (e) => {
    if (controller.locked) hotbar.cycle(Math.sign(e.deltaY));
  }, { passive: true });
  document.addEventListener('keydown', (e) => {
    if (e.code === 'F3') { e.preventDefault(); debug.toggle(); return; }
    // Screens: E toggles the inventory, E or Esc closes any open screen.
    if (e.code === 'KeyE') {
      if (screens.isOpen()) screens.closeScreen();
      else if (controller.locked) screens.openScreen('inventory');
      return;
    }
    if (e.code === 'Escape') {
      if (screens.isOpen()) { screens.closeScreen(); return; }
      if (pauseMenu.isOpen()) { pauseMenu.onResume(); return; }
    }
    if (!controller.locked) return;
    if (e.code.startsWith('Digit')) {
      const n = Number(e.code.slice(5));
      if (n >= 1 && n <= 9) hotbar.select(n - 1);
    }
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // Autosave: every 30s and when the tab hides.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) doSave();
  });

  // First lock: from the Play/Continue click gesture.
  lockPointer();

  // --- loop ---------------------------------------------------------------------
  const clock = new THREE.Clock();
  let statTimer = 0, frames = 0, fps = 0;
  let skyBucket = -1;   // last baked skyFactor bucket; -1 forces an initial bake
  let saveTimer = 0;
  let stepDist = 0;     // footstep cadence accumulator
  let wasInWater = false;

  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1);

    // Day/night: advance in real seconds; when the quantized skyFactor bucket
    // changes, every loaded chunk rebakes (the rebuild budget spreads the cost).
    worldTime = (worldTime + dt) % CYCLE_LEN;
    const sf = bucket(skyFactor(worldTime), 32);
    if (sf !== skyBucket) {
      skyBucket = sf;
      chunkRenderer.skyFactor = sf;
      for (const c of world.chunks.values()) c.dirty = true;
    }
    sky.update(camera, worldTime);

    controller.update(dt);
    const eye = controller.eyePos();
    const dir = controller.lookDir();
    if (controller.locked) interaction.update(dt, eye, dir);

    // Survival tick (walk mode only; fly is a creative-style mode).
    if (controller.locked && !stats.dead && controller.mode === 'walk') {
      const k = controller.keys;
      const moving = k.has('KeyW') || k.has('KeyA') || k.has('KeyS') || k.has('KeyD');
      const sprinting = (k.has('ShiftLeft') || k.has('ShiftRight')) && moving;
      if (physics.jumped) stats.onJump(sprinting);
      stats.update(dt, { sprinting, headInWater: physics.headInWater });
    }

    // Footsteps by distance walked + splash on water entry (walk mode only).
    if (controller.mode === 'walk' && controller.locked) {
      if (physics.onGround) {
        stepDist += Math.hypot(physics.vel.x, physics.vel.z) * dt;
        if (stepDist > 2.2) {
          stepDist = 0;
          const under = world.getBlock(
            Math.floor(physics.pos.x), Math.floor(physics.pos.y - 0.5), Math.floor(physics.pos.z));
          if (under !== BLOCK.AIR) sfx.footstep(matOf(under));
        }
      }
      if (physics.feetInWater && !wasInWater) sfx.splash();
      wasInWater = physics.feetInWater;
    }

    drops.update(dt, controller.feetPos(), hotbar);
    falling.update(dt);
    furnaces.update(dt);
    // M6: mobs think at 10Hz, spawn per second, move every frame. Fly mode is
    // peaceful (creative-style), so mobs treat it as no target.
    mobs.update(dt, {
      playerPos: controller.feetPos(),
      playerAlive: !stats.dead && controller.mode === 'walk',
      isNight: isNight(worldTime),
      skyFactor: sf,
    });
    world.update(camera.position, dt);
    chunkRenderer.update();
    dropRenderer.sync(drops.list, dt);
    fallingRenderer.sync(falling.list);
    mobRenderer.sync(mobs.list, dt);
    mobRenderer.syncArrows(mobs.projectiles.list);
    if (screens.isOpen()) screens.render();

    camera.position.set(eye.x, eye.y, eye.z);
    camera.rotation.set(controller.pitch, controller.yaw, 0);

    const t = controller.locked ? interaction.target : null;
    highlight.visible = !!t;
    if (t) highlight.position.set(t.x + 0.5, t.y + 0.5, t.z + 0.5);
    const showCrack = t && interaction.progress > 0;
    crackMesh.visible = !!showCrack;
    if (showCrack) {
      crackMesh.position.set(t.x + 0.5, t.y + 0.5, t.z + 0.5);
      // All crack textures share one shader — swapping .map needs no recompile.
      crackMesh.material.map = crackTextures[Math.min(5, Math.floor(interaction.progress * 6))];
    }

    hud.submerged = physics.headInWater && controller.mode === 'walk';
    hud.refresh(dt);
    renderer.render(scene, camera);

    // Autosave.
    saveTimer += dt;
    if (saveTimer >= 30) {
      saveTimer = 0;
      doSave();
    }

    frames++;
    statTimer += dt;
    if (statTimer >= 0.5) {
      fps = Math.round(frames / statTimer);
      frames = 0; statTimer = 0;
      if (debug.visible) {
        const p = camera.position;
        const ccx = Math.floor(p.x / 16), ccz = Math.floor(p.z / 16);
        const hx = Math.floor(p.x), hy = Math.floor(p.y), hz = Math.floor(p.z);
        debug.set(
          `Blockwild F3 — seed ${seed}\n` +
          `fps ${fps} calls ${renderer.info.render.calls} tris ${renderer.info.render.triangles}\n` +
          `xyz ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)} chunk ${ccx} ${ccz}\n` +
          `biome ${biomeAt(hx, hz)} light sky ${world.getSky(hx, hy, hz)} blk ${world.getBlk(hx, hy, hz)}\n` +
          `mode ${controller.mode} hp ${stats.hp} hunger ${stats.hunger} xp ${xp.level}\n` +
          `time ${clockHHMM(worldTime)} ${isNight(worldTime) ? 'night' : 'day'} sky ${skyBucket.toFixed(2)} sun ${sunElevation(worldTime).toFixed(2)}\n` +
          `chunks ${world.chunks.size} mobs ${mobs.list.length}\n` +
          `target ${t ? BLOCKS[t.block].name : '-'}`);
      }
    }
  });
}
