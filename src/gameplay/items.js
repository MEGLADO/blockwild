// gameplay/items.js — item registry + tool/drop rules. DOM-free, three-free.
// Item defs are keyed by string id: {id, name, tile, tool?, tier?, food?, durability?}.
// `tile` is a 16x16 sprite in the procedural atlas (render/atlas.js), drawn by
// ui/hud.js for hotbar slots. Blocks are NOT items — hotbar slots hold either
// {kind:'block', id} or {kind:'item', id} (see gameplay/hotbar.js).
// M5 adds crafting recipes for the registered tools; M6 adds mob/item drops.

import { BLOCKS } from '../world/blocks.js';

// Mining speed multiplier per tool tier: hand(0) 1, wood(1) 2, stone(2) 4,
// iron(3) 6, diamond(4) 8. Applied only when the tool type matches the block's
// `tool` field (blocks.js); otherwise speed is 1 (hand).
export const TIER_SPEED = [1, 2, 4, 6, 8];

function tool(material, kind, tier, durability) {
  const cap = material[0].toUpperCase() + material.slice(1);
  const kindCap = kind[0].toUpperCase() + kind.slice(1);
  return {
    id: `${material}_${kind}`,
    name: `${cap} ${kindCap}`,
    tile: `item_${material}_${kind}`,
    tool: kind,
    tier,
    durability,
  };
}

const LIST = [
  { id: 'apple', name: 'Apple', tile: 'item_apple', food: 4 }, // +4 hunger
  // M5 materials/gems.
  { id: 'stick', name: 'Stick', tile: 'item_stick' },
  { id: 'coal', name: 'Coal', tile: 'item_coal' }, // also charcoal (oak_log smelt — simplification)
  { id: 'iron_ingot', name: 'Iron Ingot', tile: 'item_iron_ingot' },
  { id: 'gold_ingot', name: 'Gold Ingot', tile: 'item_gold_ingot' },
  { id: 'diamond', name: 'Diamond', tile: 'item_diamond' },
  // M6 mob loot + meat. poison: {chance, hp} rolled on eat (interaction.js).
  { id: 'raw_porkchop', name: 'Raw Porkchop', tile: 'item_raw_porkchop', food: 2 },
  { id: 'cooked_porkchop', name: 'Cooked Porkchop', tile: 'item_cooked_porkchop', food: 6 },
  { id: 'raw_beef', name: 'Raw Beef', tile: 'item_raw_beef', food: 2 },
  { id: 'cooked_beef', name: 'Cooked Beef', tile: 'item_cooked_beef', food: 6 },
  { id: 'raw_chicken', name: 'Raw Chicken', tile: 'item_raw_chicken', food: 1, poison: { chance: 0.3, hp: 2 } },
  { id: 'cooked_chicken', name: 'Cooked Chicken', tile: 'item_cooked_chicken', food: 5 },
  { id: 'rotten_flesh', name: 'Rotten Flesh', tile: 'item_rotten_flesh', food: 2, poison: { chance: 0.6, hp: 2 } },
  { id: 'bone', name: 'Bone', tile: 'item_bone' },
  { id: 'string', name: 'String', tile: 'item_string' },
  { id: 'blast_powder', name: 'Blast Powder', tile: 'item_blast_powder' },
  { id: 'wool', name: 'Wool', tile: 'item_wool' },
  { id: 'feather', name: 'Feather', tile: 'item_feather' },
  // Wooden set is in the starting inventory (M4); stone/iron/diamond become
  // obtainable through M5 crafting/smelting.
  tool('wooden', 'pickaxe', 1, 60),
  tool('wooden', 'axe', 1, 60),
  tool('wooden', 'shovel', 1, 60),
  tool('wooden', 'sword', 1, 60),
  tool('stone', 'pickaxe', 2, 132),
  tool('stone', 'axe', 2, 132),
  tool('stone', 'shovel', 2, 132),
  tool('stone', 'sword', 2, 132),
  tool('iron', 'pickaxe', 3, 251),
  tool('iron', 'axe', 3, 251),
  tool('iron', 'shovel', 3, 251),
  tool('iron', 'sword', 3, 251),
  tool('diamond', 'pickaxe', 4, 1562),
  tool('diamond', 'axe', 4, 1562),
  tool('diamond', 'shovel', 4, 1562),
  tool('diamond', 'sword', 4, 1562),
];

export const ITEMS = {}; // id -> def
for (const it of LIST) ITEMS[it.id] = it;

export function getItem(id) { return ITEMS[id] || null; }

// Unified content keys ('block:17' / 'item:stick') shared by drops, crafting
// recipes and the furnace smelt/fuel tables.
export function blockKey(id) { return 'block:' + id; }
export function itemKey(id) { return 'item:' + id; }
export function slotKey(slot) {
  if (!slot) return null;
  return slot.kind === 'block' ? 'block:' + slot.id : 'item:' + slot.id;
}
export function parseKey(key) {
  const i = key.indexOf(':');
  const kind = key.slice(0, i), raw = key.slice(i + 1);
  return { kind, id: kind === 'block' ? Number(raw) : raw };
}

// The item def held in a hotbar slot, or null for empty/block slots.
function heldTool(slot) {
  if (!slot || slot.kind !== 'item') return null;
  const def = getItem(slot.id);
  return def && def.tool ? def : null;
}

// Seconds to break `blockId` with the given hotbar slot (null = empty hand).
// speedMult = tier speed when the held tool's type matches the block's `tool`
// field, else 1. Infinity hardness (bedrock) stays Infinity at any speed.
export function breakTimeFor(blockId, slot) {
  const def = BLOCKS[blockId];
  const tool = heldTool(slot);
  const speed = tool && def.tool === tool.tool ? TIER_SPEED[tool.tier] : 1;
  return def.hardness / speed;
}

// Content key ('block:4' / 'item:coal') dropped on break with the given hotbar
// slot, or null. minTier == 0 -> drops as before; otherwise requires a held
// tool of matching type with tier >= minTier. (Glass is minTier 0 and drops
// itself by hand — deliberate simplification.)
export function dropFor(blockId, slot) {
  const def = BLOCKS[blockId];
  if (def.minTier > 0) {
    const tool = heldTool(slot);
    if (!tool || tool.tool !== def.tool || tool.tier < def.minTier) return null;
  }
  if (def.dropItem) return 'item:' + def.dropItem;
  if (def.drops != null) return 'block:' + def.drops;
  return null;
}
