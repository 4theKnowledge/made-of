/**
 * Recipe match's starter levels (T-0818). Every recipe is a live two-
 * ingredient recipe in the knowledge base (checked against production,
 * 16 and 17 Dec 2026), and every item is live with a pictogram. A level
 * has no hub item (one that pairs with most of the others): a fresh board
 * may hold no pair, so a hub would fill it. About 40 recipes in all: the
 * levels ship in the app, never the graph.
 */
import type { MatchItem, MatchLevel } from './engine';

/** Name, tier, kind: what a tile needs (pictograms load by name). */
export const MATCH_ITEMS: Record<string, MatchItem> = Object.fromEntries(
  (
    [
      ['air', 'N', 'mineral'],
      ['ash', 'M', 'substance'],
      ['brick', 'M', 'substance'],
      ['chocolate', 'P', 'food'],
      ['clay', 'N', 'mineral'],
      ['cocoa', 'M', 'food'],
      ['cow', 'N', 'living'],
      ['egg', 'M', 'food'],
      ['flax fibre', 'M', 'substance'],
      ['flour', 'M', 'food'],
      ['furnace', 'P', 'tool'],
      ['glass', 'M', 'substance'],
      ['gloves', 'P', 'object'],
      ['jar', 'P', 'object'],
      ['kiln', 'P', 'tool'],
      ['leather', 'M', 'substance'],
      ['knitting needles', 'P', 'tool'],
      ['lye', 'M', 'substance'],
      ['mill', 'P', 'tool'],
      ['olive oil', 'M', 'food'],
      ['olives', 'M', 'food'],
      ['pasta', 'P', 'food'],
      ['press', 'P', 'tool'],
      ['rock', 'N', 'mineral'],
      ['rope', 'C', 'part'],
      ['salt', 'M', 'food'],
      ['saw', 'P', 'tool'],
      ['shears', 'P', 'tool'],
      ['sheep', 'N', 'living'],
      ['soap', 'P', 'object'],
      ['spinning wheel', 'P', 'tool'],
      ['steel', 'M', 'substance'],
      ['sugar', 'M', 'food'],
      ['sugar beet', 'N', 'living'],
      ['thread', 'M', 'substance'],
      ['tree', 'N', 'living'],
      ['water', 'N', 'mineral'],
      ['wheat', 'N', 'living'],
      ['window', 'P', 'object'],
      ['wood', 'M', 'substance'],
      ['wool', 'M', 'substance'],
      ['beeswax', 'M', 'substance'],
      ['bell', 'P', 'object'],
      ['birthday cake', 'P', 'food'],
      ['bottle', 'P', 'object'],
      ['bronze', 'M', 'substance'],
      ['cake', 'P', 'food'],
      ['candle', 'P', 'object'],
      ['charcoal', 'M', 'energy'],
      ['copper ore', 'N', 'mineral'],
      ['copper wire', 'M', 'substance'],
      ['cotton', 'M', 'substance'],
      ['cotton gin', 'P', 'tool'],
      ['cotton plant', 'N', 'living'],
      ['fabric', 'M', 'substance'],
      ['fridge', 'P', 'tool'],
      ['hammer', 'P', 'tool'],
      ['ice', 'M', 'mineral'],
      ['linen', 'M', 'substance'],
      ['loom', 'P', 'tool'],
      ['nail', 'C', 'part'],
      ['paper', 'M', 'substance'],
      ['plastic', 'M', 'substance'],
      ['refined copper', 'M', 'substance'],
      ['sail', 'C', 'part'],
      ['table', 'P', 'object'],
      ['wheel', 'C', 'part'],
    ] as const
  ).map(([name, tier, kind]) => [name, { name, tier, kind }]),
);

/**
 * Budgets sit a couple of moves above what the test bot (takes the hint
 * every move) needs in 80 games of 100 (T-0820), so a level asks for some
 * thought without being a wall. Goals are about twice round 3's (T-0822):
 * with cascades back, a lucky chain helps without finishing the level.
 * Levels whose base items pair with each other directly (Glassworks,
 * Spinning, Foundry, Paper mill) carry a filler item that pairs with
 * nothing, or falling tiles cascade through the whole goal.
 */
export const MATCH_LEVELS: MatchLevel[] = [
  {
    id: 'pottery',
    title: 'Pottery',
    base: ['rock', 'water', 'kiln', 'salt'],
    recipes: [
      { a: 'rock', b: 'water', makes: 'clay' },
      { a: 'clay', b: 'kiln', makes: 'brick' },
    ],
    goals: [{ item: 'brick', count: 24 }],
    moves: 29,
  },
  {
    id: 'gloves',
    title: 'Gloves',
    base: ['cow', 'salt', 'thread', 'water'],
    recipes: [
      { a: 'cow', b: 'salt', makes: 'leather' },
      { a: 'leather', b: 'thread', makes: 'gloves' },
    ],
    goals: [{ item: 'gloves', count: 24 }],
    moves: 29,
  },
  {
    id: 'bakery',
    title: 'Pasta',
    base: ['rock', 'wood', 'wheat', 'egg'],
    recipes: [
      { a: 'rock', b: 'wood', makes: 'mill' },
      { a: 'mill', b: 'wheat', makes: 'flour' },
      { a: 'egg', b: 'flour', makes: 'pasta' },
    ],
    goals: [{ item: 'pasta', count: 24 }],
    moves: 25,
  },
  {
    id: 'glassworks',
    title: 'Glassworks',
    base: ['brick', 'steel', 'glass', 'wood', 'rock'],
    recipes: [
      { a: 'brick', b: 'steel', makes: 'furnace' },
      { a: 'furnace', b: 'glass', makes: 'jar' },
      { a: 'glass', b: 'wood', makes: 'window' },
    ],
    goals: [
      { item: 'jar', count: 8 },
      { item: 'window', count: 16 },
    ],
    moves: 32,
  },
  {
    id: 'spinning',
    title: 'Spinning',
    base: ['sheep', 'shears', 'spinning wheel', 'flax fibre', 'water'],
    recipes: [
      { a: 'sheep', b: 'shears', makes: 'wool' },
      { a: 'spinning wheel', b: 'wool', makes: 'thread' },
      { a: 'flax fibre', b: 'spinning wheel', makes: 'rope' },
    ],
    goals: [
      { item: 'thread', count: 12 },
      { item: 'rope', count: 12 },
    ],
    moves: 38,
  },
  {
    id: 'workshop',
    title: 'Workshop',
    base: ['steel', 'wood', 'tree', 'rock'],
    recipes: [
      { a: 'steel', b: 'wood', makes: 'saw' },
      { a: 'saw', b: 'tree', makes: 'wood' },
      { a: 'saw', b: 'wood', makes: 'knitting needles' },
    ],
    goals: [{ item: 'knitting needles', count: 12 }],
    moves: 40,
  },
  {
    id: 'chocolate',
    title: 'Chocolate',
    base: ['rock', 'wood', 'sugar beet', 'cocoa'],
    recipes: [
      { a: 'rock', b: 'wood', makes: 'mill' },
      { a: 'mill', b: 'sugar beet', makes: 'sugar' },
      { a: 'cocoa', b: 'sugar', makes: 'chocolate' },
    ],
    goals: [{ item: 'chocolate', count: 24 }],
    moves: 25,
  },
  {
    id: 'soap',
    title: 'Soap',
    base: ['air', 'wood', 'water', 'olives', 'press'],
    recipes: [
      { a: 'air', b: 'wood', makes: 'ash' },
      { a: 'ash', b: 'water', makes: 'lye' },
      { a: 'olives', b: 'press', makes: 'olive oil' },
      { a: 'lye', b: 'olive oil', makes: 'soap' },
    ],
    goals: [{ item: 'soap', count: 16 }],
    moves: 38,
  },
  // T-0822: levels 9 on, checked against production 17 Dec 2026.
  {
    id: 'candles',
    title: 'Candles',
    base: ['thread', 'beeswax', 'cake', 'salt'],
    recipes: [
      { a: 'beeswax', b: 'thread', makes: 'candle' },
      { a: 'cake', b: 'candle', makes: 'birthday cake' },
    ],
    goals: [{ item: 'birthday cake', count: 24 }],
    moves: 29,
  },
  {
    id: 'weaving',
    title: 'Weaving',
    base: ['cotton plant', 'cotton gin', 'spinning wheel', 'loom'],
    recipes: [
      { a: 'cotton gin', b: 'cotton plant', makes: 'cotton' },
      { a: 'cotton', b: 'spinning wheel', makes: 'thread' },
      { a: 'loom', b: 'thread', makes: 'fabric' },
    ],
    goals: [{ item: 'fabric', count: 24 }],
    moves: 25,
  },
  {
    id: 'copper',
    title: 'Copper wire',
    base: ['copper ore', 'furnace', 'plastic', 'rock'],
    recipes: [
      { a: 'copper ore', b: 'furnace', makes: 'refined copper' },
      { a: 'plastic', b: 'refined copper', makes: 'copper wire' },
    ],
    goals: [{ item: 'copper wire', count: 28 }],
    moves: 33,
  },
  {
    id: 'foundry',
    title: 'Foundry',
    base: ['bronze', 'glass', 'furnace', 'clay', 'kiln', 'rock'],
    recipes: [
      { a: 'bronze', b: 'furnace', makes: 'bell' },
      { a: 'furnace', b: 'glass', makes: 'bottle' },
      { a: 'clay', b: 'kiln', makes: 'brick' },
    ],
    goals: [
      { item: 'bell', count: 8 },
      { item: 'bottle', count: 8 },
      { item: 'brick', count: 8 },
    ],
    moves: 30,
  },
  {
    id: 'sailmaker',
    title: 'Sailmaker',
    base: ['flax fibre', 'spinning wheel', 'linen', 'water'],
    recipes: [
      { a: 'flax fibre', b: 'spinning wheel', makes: 'rope' },
      { a: 'linen', b: 'rope', makes: 'sail' },
    ],
    goals: [{ item: 'sail', count: 28 }],
    moves: 33,
  },
  {
    id: 'carpentry',
    title: 'Carpentry',
    base: ['steel', 'press', 'wood', 'rock'],
    recipes: [
      { a: 'press', b: 'steel', makes: 'nail' },
      { a: 'nail', b: 'wood', makes: 'table' },
      { a: 'steel', b: 'wood', makes: 'hammer' },
    ],
    goals: [
      { item: 'table', count: 10 },
      { item: 'hammer', count: 10 },
    ],
    moves: 36,
  },
  {
    id: 'paper',
    title: 'Paper mill',
    base: ['wood', 'water', 'kiln', 'fridge', 'rock'],
    recipes: [
      { a: 'water', b: 'wood', makes: 'paper' },
      { a: 'kiln', b: 'wood', makes: 'charcoal' },
      { a: 'fridge', b: 'water', makes: 'ice' },
    ],
    goals: [
      { item: 'paper', count: 5 },
      { item: 'charcoal', count: 5 },
      { item: 'ice', count: 5 },
    ],
    moves: 39,
  },
  {
    id: 'wheelwright',
    title: 'Wheelwright',
    base: ['steel', 'wood', 'sheep', 'shears'],
    recipes: [
      { a: 'steel', b: 'wood', makes: 'wheel' },
      { a: 'wheel', b: 'wood', makes: 'spinning wheel' },
      { a: 'sheep', b: 'shears', makes: 'wool' },
      { a: 'spinning wheel', b: 'wool', makes: 'thread' },
    ],
    goals: [{ item: 'thread', count: 12 }],
    moves: 41,
  },
  {
    id: 'birthday',
    title: 'Birthday',
    base: ['sheep', 'shears', 'spinning wheel', 'beeswax', 'cake'],
    recipes: [
      { a: 'sheep', b: 'shears', makes: 'wool' },
      { a: 'spinning wheel', b: 'wool', makes: 'thread' },
      { a: 'beeswax', b: 'thread', makes: 'candle' },
      { a: 'cake', b: 'candle', makes: 'birthday cake' },
    ],
    goals: [{ item: 'birthday cake', count: 16 }],
    moves: 29,
  },
];
