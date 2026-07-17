// gameplay/interaction.js — block break/place logic + eating. DOM-free (node tests).
// main.js feeds pointer state + eye ray each frame; render reads target/progress
// for the highlight box and crack overlay.
// M4: break time and drops go through the pure helpers in gameplay/items.js
// (breakTimeFor/dropFor) so tools get tier speed and blocks with minTier need a
// real tool; breaking any block while holding a tool costs 1 durability. RMB
// with a food item eats it (0.5s cooldown), with a tool does nothing, with a
// block places as before.
// M5: drops are content keys (item drops like coal/diamond); onBreak(blockId,
// x,y,z) pays ore XP; RMB on a crafting_table/furnace fires onUseBlock(hit)
// (opens its screen) instead of placing.

import { BLOCKS, BLOCK, isWater } from '../world/blocks.js';
import { getItem, breakTimeFor, dropFor, parseKey } from './items.js';
import { raycast } from '../player/raycast.js';
import { PLAYER_WIDTH, PLAYER_HEIGHT } from '../player/physics.js';

const REACH = 5;
const PLACE_REPEAT = 0.25; // seconds between hold-repeat placements
const EAT_COOLDOWN = 0.5;  // seconds between bites

function sameVoxel(a, b) {
  if (!a || !b) return a === b;
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

export class Interaction {
  constructor(world, hotbar, drops, player, stats) {
    this.world = world;
    this.hotbar = hotbar;
    this.drops = drops;
    this.player = player; // PlayerPhysics (for the place-into-self check)
    this.stats = stats;   // PlayerStats (eating)
    this.target = null;   // raycast hit of the aimed block, or null
    this.progress = 0;    // 0..1 break progress
    this.breaking = false;
    this.placing = false;
    this._placeTimer = 0;
    this._eatTimer = 0;
    this.onBreak = null;    // callback(blockId, x, y, z) — M5 ore XP / M7 break sound
    this.onUseBlock = null; // callback(hit) — M5 crafting table / furnace screens
    this.onPlace = null;    // callback() — M7 place sound
    this.onEat = null;      // callback() — M7 eat sound
    this.onToolBreak = null;// callback() — M7 tool-break sound
    this.eatRng = Math.random; // M6 food poisoning rolls (tests inject)
  }

  setBreaking(b) {
    this.breaking = b;
    if (!b) this.progress = 0;
  }

  setPlacing(b) {
    if (b && !this.placing) this._rmbPress();
    this.placing = b;
  }

  // RMB dispatch: use-block (crafting table/furnace) -> open its screen,
  // food -> eat, tool -> nothing, block/empty -> place.
  _rmbPress() {
    const t = this.target;
    if (t && (t.block === BLOCK.CRAFTING_TABLE || t.block === BLOCK.FURNACE)) {
      if (this.onUseBlock) this.onUseBlock(t);
      return;
    }
    const slot = this.hotbar.selected();
    const item = slot && slot.kind === 'item' ? getItem(slot.id) : null;
    if (item) {
      if (item.food) this._tryEat(); // tools: RMB does nothing
      return;
    }
    this.tryPlace();
    this._placeTimer = PLACE_REPEAT;
  }

  _tryEat() {
    if (this._eatTimer > 0 || !this.stats) return;
    const slot = this.hotbar.selected();
    const item = slot && slot.kind === 'item' ? getItem(slot.id) : null;
    if (!item || !item.food) return;
    this.stats.eat(item.food);
    // M6: risky foods can poison (raw chicken 30%, rotten flesh 60%).
    if (item.poison && this.eatRng() < item.poison.chance) {
      this.stats.damage(item.poison.hp, 'poison');
    }
    this.hotbar.removeSelected(1);
    this._eatTimer = EAT_COOLDOWN;
    if (this.onEat) this.onEat();
  }

  update(dt, origin, dir) {
    this._eatTimer = Math.max(0, this._eatTimer - dt);

    const hit = origin && dir ? raycast(this.world, origin, dir, REACH) : null;
    if (!sameVoxel(hit, this.target)) this.progress = 0; // retarget resets
    this.target = hit;

    if (this.breaking && hit) {
      const slot = this.hotbar.selected();
      const time = breakTimeFor(hit.block, slot);
      if (Number.isFinite(time)) { // bedrock (Infinity) never breaks
        this.progress += dt / Math.max(time, 1e-4);
        if (this.progress >= 1) {
          this.world.setBlock(hit.x, hit.y, hit.z, BLOCK.AIR);
          const key = dropFor(hit.block, slot);
          if (key) { // content key -> slot for the drop entity (M5 item drops)
            this.drops.spawn(parseKey(key), hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
          }
          if (this.onBreak) this.onBreak(hit.block, hit.x, hit.y, hit.z);
          if (this.hotbar.damageSelectedTool() && this.onToolBreak) this.onToolBreak();
          this.progress = 0;
        }
      }
    }

    if (this.placing) {
      this._placeTimer -= dt;
      if (this._placeTimer <= 0) {
        this._rmbPress(); // blocks repeat-place; food re-eats on its cooldown
        this._placeTimer = PLACE_REPEAT;
      }
    }
  }

  // Place the selected block on the targeted face. Rules: cell must be air or
  // water (any level), must not intersect the player AABB, and the stack must
  // be non-empty. Torches follow these same rules and may float (no support
  // check — M7 polish); placing against a torch face works since torches are
  // raycast-targetable. Water itself can't be placed yet (no bucket — M7).
  tryPlace() {
    const hit = this.target;
    if (!hit || (hit.nx === 0 && hit.ny === 0 && hit.nz === 0)) return false;
    const slot = this.hotbar.selected();
    if (!slot || slot.kind !== 'block' || slot.count <= 0) return false;

    const cx = hit.x + hit.nx, cy = hit.y + hit.ny, cz = hit.z + hit.nz;
    const existing = this.world.getBlock(cx, cy, cz);
    if (existing !== BLOCK.AIR && !isWater(existing)) return false;

    const p = this.player.pos, half = PLAYER_WIDTH / 2;
    const overlap =
      cx + 1 > p.x - half && cx < p.x + half &&
      cy + 1 > p.y && cy < p.y + PLAYER_HEIGHT &&
      cz + 1 > p.z - half && cz < p.z + half;
    if (overlap) return false;

    if (!this.world.setBlock(cx, cy, cz, slot.id)) return false;
    this.hotbar.removeSelected(1);
    if (this.onPlace) this.onPlace();
    return true;
  }
}
