// world/blocks.js — block registry. DOM-free (node tests).
// tex values are tile names in the procedural atlas (render/atlas.js).
// hardness = seconds to break by hand (Infinity = unbreakable); M4 tool tiers
// scale this via gameplay/items.js breakTimeFor using the fields below.
// drops = BLOCK id spawned on break (null = none); dropItem = ITEM id spawned
// instead (coal/diamond ores). minTier > 0 requires a held tool of matching
// `tool` type with tier >= minTier, else nothing drops (glass keeps dropping
// itself by hand — deliberate simplification).
// xp = XP points awarded on break (gameplay/xp.js).
// tool = tool family that mines this block fast ('pickaxe'|'axe'|'shovel'|null).
// falls = sand/gravel gravity (gameplay/fallingblocks.js).
// waterLevel: 0 = source, 1..7 = flowing levels (world/waterflow.js); null = not water.
// emits = torch-light level 0..15 (world/lighting.js block-light pass).
// model = 'cube' (6-face) or 'cross' (two intersecting quads, MC plant-style).
// targetable = raycast can aim at it (break/place-against); false for air/water.

import { clamp } from '../core/math.js';

function def(id, name, solid, opaque, hardness, drops, tex, opts = {}) {
  return {
    id, name, solid, opaque, transparent: !opaque, hardness, drops, tex,
    emits: opts.emits || 0,
    model: opts.model || 'cube',
    targetable: opts.targetable !== undefined ? opts.targetable : solid,
    tool: opts.tool || null,
    minTier: opts.minTier || 0,
    falls: opts.falls || false,
    waterLevel: opts.waterLevel !== undefined ? opts.waterLevel : null,
    dropItem: opts.dropItem || null,
    xp: opts.xp || 0,
  };
}

const LIST = [
  def(0,  'air',          false, false, 0,        null, { top: 'air',        side: 'air',        bottom: 'air' }),
  def(1,  'grass',        true,  true,  0.75,     2,    { top: 'grass_top',  side: 'grass_side', bottom: 'dirt' }, { tool: 'shovel' }),
  def(2,  'dirt',         true,  true,  0.75,     2,    { top: 'dirt',       side: 'dirt',       bottom: 'dirt' }, { tool: 'shovel' }),
  def(3,  'stone',        true,  true,  4,        4,    { top: 'stone',      side: 'stone',      bottom: 'stone' }, { tool: 'pickaxe', minTier: 1 }),
  def(4,  'cobblestone',  true,  true,  4,        4,    { top: 'cobblestone',side: 'cobblestone',bottom: 'cobblestone' }, { tool: 'pickaxe' }),
  def(5,  'sand',         true,  true,  0.75,     5,    { top: 'sand',       side: 'sand',       bottom: 'sand' }, { tool: 'shovel', falls: true }),
  def(6,  'sandstone',    true,  true,  2.5,      6,    { top: 'sandstone',  side: 'sandstone',  bottom: 'sandstone' }, { tool: 'pickaxe' }),
  def(7,  'gravel',       true,  true,  0.8,      7,    { top: 'gravel',     side: 'gravel',     bottom: 'gravel' }, { tool: 'shovel', falls: true }),
  // water = source (level 0). Flowing levels water1..water7 are ids 20..26 below.
  def(8,  'water',        false, false, 0,        null, { top: 'water',      side: 'water',      bottom: 'water' }, { waterLevel: 0 }),
  def(9,  'bedrock',      true,  true,  Infinity, null, { top: 'bedrock',    side: 'bedrock',    bottom: 'bedrock' }),
  def(10, 'oak_log',      true,  true,  2,        10,   { top: 'log_top',    side: 'log_side',   bottom: 'log_top' }, { tool: 'axe' }),
  // oak_leaves: not opaque, so light passes through at the full cost of 1 per
  // cell — deliberate M3 simplification (MC attenuates leaves extra).
  def(11, 'oak_leaves',   true,  false, 0.3,      null, { top: 'leaves',     side: 'leaves',     bottom: 'leaves' }),
  def(12, 'snow',         true,  true,  0.5,      12,   { top: 'snow',       side: 'snow',       bottom: 'snow' }, { tool: 'shovel' }),
  // M5: coal/diamond ores drop ITEMS (dropItem) and award XP on break; iron and
  // gold ores drop themselves as blocks and are smelted (gameplay/furnace.js).
  def(13, 'coal_ore',     true,  true,  5,        null, { top: 'coal_ore',   side: 'coal_ore',   bottom: 'coal_ore' }, { tool: 'pickaxe', minTier: 1, dropItem: 'coal', xp: 2 }),
  def(14, 'iron_ore',     true,  true,  6,        14,   { top: 'iron_ore',   side: 'iron_ore',   bottom: 'iron_ore' }, { tool: 'pickaxe', minTier: 2, xp: 0 }),
  def(15, 'gold_ore',     true,  true,  6,        15,   { top: 'gold_ore',   side: 'gold_ore',   bottom: 'gold_ore' }, { tool: 'pickaxe', minTier: 3, xp: 3 }),
  def(16, 'diamond_ore',  true,  true,  6,        null, { top: 'diamond_ore',side: 'diamond_ore',bottom: 'diamond_ore' }, { tool: 'pickaxe', minTier: 3, dropItem: 'diamond', xp: 4 }),
  def(17, 'oak_planks',   true,  true,  2,        17,   { top: 'planks',     side: 'planks',     bottom: 'planks' }, { tool: 'axe' }),
  def(18, 'glass',        true,  false, 0.45,     18,   { top: 'glass',      side: 'glass',      bottom: 'glass' }),
  // torch: non-solid cross model; targetable so it can be aimed at and broken.
  // Floating torches are allowed for now (no support check — M7 polish).
  def(19, 'torch',        false, false, 0.05,     19,   { top: 'torch',      side: 'torch',      bottom: 'torch' },
    { emits: 14, model: 'cross', targetable: true }),
  // Flowing water levels 1..7 (M4). Same tile, non-solid/opaque/targetable like
  // the source; ids are contiguous so waterLevel == id - 19 for flowing water.
  def(20, 'water1',       false, false, 0,        null, { top: 'water',      side: 'water',      bottom: 'water' }, { waterLevel: 1 }),
  def(21, 'water2',       false, false, 0,        null, { top: 'water',      side: 'water',      bottom: 'water' }, { waterLevel: 2 }),
  def(22, 'water3',       false, false, 0,        null, { top: 'water',      side: 'water',      bottom: 'water' }, { waterLevel: 3 }),
  def(23, 'water4',       false, false, 0,        null, { top: 'water',      side: 'water',      bottom: 'water' }, { waterLevel: 4 }),
  def(24, 'water5',       false, false, 0,        null, { top: 'water',      side: 'water',      bottom: 'water' }, { waterLevel: 5 }),
  def(25, 'water6',       false, false, 0,        null, { top: 'water',      side: 'water',      bottom: 'water' }, { waterLevel: 6 }),
  def(26, 'water7',       false, false, 0,        null, { top: 'water',      side: 'water',      bottom: 'water' }, { waterLevel: 7 }),
  // M5 utility blocks. Furnace has no orientation state (same texture all
  // around, darker top) — facing is M7 polish.
  def(27, 'crafting_table', true, true, 2,        27,   { top: 'crafting_table_top', side: 'crafting_table_side', bottom: 'planks' }, { tool: 'axe' }),
  def(28, 'furnace',      true,  true,  3.5,      28,   { top: 'furnace_top', side: 'furnace_side', bottom: 'furnace_side' }, { tool: 'pickaxe' }),
];

export const BLOCKS = LIST;                 // id -> def
export const BLOCK = {};                    // name -> id
for (const b of LIST) BLOCK[b.name.toUpperCase()] = b.id;

export function isOpaque(id) { return BLOCKS[id].opaque; }
export function isSolid(id) { return BLOCKS[id].solid; }
export function isTargetable(id) { return BLOCKS[id].targetable; }

// Any of the 8 water ids (source + 7 flowing levels).
export function isWater(id) {
  const b = BLOCKS[id];
  return !!b && b.waterLevel !== null;
}
// 0 for the source, 1..7 for flowing levels (call isWater first).
export function waterLevel(id) { return BLOCKS[id].waterLevel; }
// Block id for a given water level (clamped to 0..7).
export function waterIdForLevel(level) {
  const l = clamp(level, 0, 7);
  return l === 0 ? BLOCK.WATER : BLOCK['WATER' + l];
}
