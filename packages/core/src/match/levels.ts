/**
 * Forge's levels (T-0818). Every recipe is a live two-
 * ingredient recipe in the knowledge base (checked against production,
 * 16 and 17 Dec 2026), and every item is live with a pictogram. A level
 * has no hub item (one that pairs with most of the others): a fresh board
 * may hold no pair, so a hub would fill it. About 55 recipes in all: the
 * levels ship in the app, never the graph. From level 18 (T-0825) recipes
 * take three or four ingredients, lined up in a row or column; levels whose
 * base items alone make one set their own `refill`, or chance alone lines
 * them up through the goal.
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
      ['barley', 'N', 'living'],
      ['barrel', 'P', 'tool'],
      ['beer', 'P', 'food'],
      ['bread', 'P', 'food'],
      ['butter', 'P', 'food'],
      ['cheese', 'P', 'food'],
      ['churn', 'P', 'tool'],
      ['coffee', 'P', 'food'],
      ['coffee beans', 'M', 'food'],
      ['cucumber', 'M', 'food'],
      ['frying pan', 'P', 'tool'],
      ['gunpowder', 'M', 'substance'],
      ['kettle', 'P', 'tool'],
      ['malt', 'M', 'food'],
      ['milk', 'M', 'food'],
      ['oven', 'P', 'tool'],
      ['pancake', 'P', 'food'],
      ['pickle', 'P', 'food'],
      ['saltpetre', 'N', 'mineral'],
      ['sandwich', 'P', 'food'],
      ['sulfur', 'F', 'element'],
      ['tea', 'P', 'food'],
      ['tea leaves', 'M', 'food'],
      ['vinegar', 'P', 'food'],
      ['yeast', 'N', 'living'],
    ] as const
  ).map(([name, tier, kind]) => [name, { name, tier, kind }]),
);
// Elements show their symbol, not a pictogram.
MATCH_ITEMS.sulfur.symbol = 'S';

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
      { parts: ['rock', 'water'], makes: 'clay' },
      { parts: ['clay', 'kiln'], makes: 'brick' },
    ],
    goals: [{ item: 'brick', count: 24 }],
    moves: 24,
  },
  {
    id: 'gloves',
    title: 'Gloves',
    base: ['cow', 'salt', 'thread', 'water'],
    recipes: [
      { parts: ['cow', 'salt'], makes: 'leather' },
      { parts: ['leather', 'thread'], makes: 'gloves' },
    ],
    goals: [{ item: 'gloves', count: 24 }],
    moves: 24,
  },
  {
    id: 'bakery',
    title: 'Pasta',
    base: ['rock', 'wood', 'wheat', 'egg'],
    recipes: [
      { parts: ['rock', 'wood'], makes: 'mill' },
      { parts: ['mill', 'wheat'], makes: 'flour' },
      { parts: ['egg', 'flour'], makes: 'pasta' },
    ],
    goals: [{ item: 'pasta', count: 24 }],
    moves: 29,
  },
  {
    id: 'glassworks',
    title: 'Glassworks',
    base: ['brick', 'steel', 'glass', 'wood', 'rock'],
    recipes: [
      { parts: ['brick', 'steel'], makes: 'furnace' },
      { parts: ['furnace', 'glass'], makes: 'jar' },
      { parts: ['glass', 'wood'], makes: 'window' },
    ],
    goals: [
      { item: 'jar', count: 8 },
      { item: 'window', count: 16 },
    ],
    moves: 25,
  },
  {
    id: 'spinning',
    title: 'Spinning',
    base: ['sheep', 'shears', 'spinning wheel', 'flax fibre', 'water'],
    recipes: [
      { parts: ['sheep', 'shears'], makes: 'wool' },
      { parts: ['spinning wheel', 'wool'], makes: 'thread' },
      { parts: ['flax fibre', 'spinning wheel'], makes: 'rope' },
    ],
    goals: [
      { item: 'thread', count: 12 },
      { item: 'rope', count: 12 },
    ],
    moves: 33,
  },
  {
    id: 'workshop',
    title: 'Workshop',
    base: ['steel', 'wood', 'tree', 'rock'],
    recipes: [
      { parts: ['steel', 'wood'], makes: 'saw' },
      { parts: ['saw', 'tree'], makes: 'wood' },
      { parts: ['saw', 'wood'], makes: 'knitting needles' },
    ],
    goals: [{ item: 'knitting needles', count: 12 }],
    moves: 27,
  },
  {
    id: 'chocolate',
    title: 'Chocolate',
    base: ['rock', 'wood', 'sugar beet', 'cocoa'],
    recipes: [
      { parts: ['rock', 'wood'], makes: 'mill' },
      { parts: ['mill', 'sugar beet'], makes: 'sugar' },
      { parts: ['cocoa', 'sugar'], makes: 'chocolate' },
    ],
    goals: [{ item: 'chocolate', count: 24 }],
    moves: 29,
  },
  {
    id: 'soap',
    title: 'Soap',
    base: ['air', 'wood', 'water', 'olives', 'press'],
    recipes: [
      { parts: ['air', 'wood'], makes: 'ash' },
      { parts: ['ash', 'water'], makes: 'lye' },
      { parts: ['olives', 'press'], makes: 'olive oil' },
      { parts: ['lye', 'olive oil'], makes: 'soap' },
    ],
    goals: [{ item: 'soap', count: 16 }],
    moves: 44,
  },
  // T-0822: levels 9 on, checked against production 17 Dec 2026.
  {
    id: 'candles',
    title: 'Candles',
    base: ['thread', 'beeswax', 'cake', 'salt'],
    recipes: [
      { parts: ['beeswax', 'thread'], makes: 'candle' },
      { parts: ['cake', 'candle'], makes: 'birthday cake' },
    ],
    goals: [{ item: 'birthday cake', count: 24 }],
    moves: 24,
  },
  {
    id: 'weaving',
    title: 'Weaving',
    base: ['cotton plant', 'cotton gin', 'spinning wheel', 'loom'],
    recipes: [
      { parts: ['cotton gin', 'cotton plant'], makes: 'cotton' },
      { parts: ['cotton', 'spinning wheel'], makes: 'thread' },
      { parts: ['loom', 'thread'], makes: 'fabric' },
    ],
    goals: [{ item: 'fabric', count: 24 }],
    moves: 29,
  },
  {
    id: 'copper',
    title: 'Copper wire',
    base: ['copper ore', 'furnace', 'plastic', 'rock'],
    recipes: [
      { parts: ['copper ore', 'furnace'], makes: 'refined copper' },
      { parts: ['plastic', 'refined copper'], makes: 'copper wire' },
    ],
    goals: [{ item: 'copper wire', count: 28 }],
    moves: 28,
  },
  {
    id: 'foundry',
    title: 'Foundry',
    base: ['bronze', 'glass', 'furnace', 'wood', 'rock'],
    recipes: [
      { parts: ['bronze', 'furnace'], makes: 'bell' },
      { parts: ['furnace', 'glass'], makes: 'bottle' },
      { parts: ['glass', 'wood'], makes: 'window' },
    ],
    goals: [
      { item: 'bell', count: 10 },
      { item: 'bottle', count: 10 },
      { item: 'window', count: 10 },
    ],
    moves: 31,
  },
  {
    id: 'sailmaker',
    title: 'Sailmaker',
    base: ['flax fibre', 'spinning wheel', 'linen', 'water'],
    recipes: [
      { parts: ['flax fibre', 'spinning wheel'], makes: 'rope' },
      { parts: ['linen', 'rope'], makes: 'sail' },
    ],
    goals: [{ item: 'sail', count: 28 }],
    moves: 28,
  },
  {
    id: 'carpentry',
    title: 'Carpentry',
    base: ['steel', 'press', 'wood', 'rock'],
    recipes: [
      { parts: ['press', 'steel'], makes: 'nail' },
      { parts: ['nail', 'wood'], makes: 'table' },
    ],
    // No hammer (steel + wood): with steel and wood in two recipes each the
    // board was nearly all partners and reshuffled in a third of games (T-0834).
    goals: [{ item: 'table', count: 20 }],
    moves: 21,
  },
  {
    id: 'paper',
    title: 'Paper mill',
    base: ['wood', 'water', 'kiln', 'fridge', 'rock'],
    recipes: [
      { parts: ['water', 'wood'], makes: 'paper' },
      { parts: ['kiln', 'wood'], makes: 'charcoal' },
      { parts: ['fridge', 'water'], makes: 'ice' },
    ],
    goals: [
      { item: 'paper', count: 10 },
      { item: 'charcoal', count: 10 },
      { item: 'ice', count: 10 },
    ],
    moves: 33,
  },
  {
    id: 'wheelwright',
    title: 'Wheelwright',
    base: ['steel', 'wood', 'sheep', 'shears'],
    recipes: [
      { parts: ['steel', 'wood'], makes: 'wheel' },
      { parts: ['wheel', 'wood'], makes: 'spinning wheel' },
      { parts: ['sheep', 'shears'], makes: 'wool' },
      { parts: ['spinning wheel', 'wool'], makes: 'thread' },
    ],
    goals: [{ item: 'thread', count: 12 }],
    moves: 34,
  },
  {
    id: 'birthday',
    title: 'Birthday',
    base: ['sheep', 'shears', 'spinning wheel', 'beeswax', 'cake'],
    recipes: [
      { parts: ['sheep', 'shears'], makes: 'wool' },
      { parts: ['spinning wheel', 'wool'], makes: 'thread' },
      { parts: ['beeswax', 'thread'], makes: 'candle' },
      { parts: ['cake', 'candle'], makes: 'birthday cake' },
    ],
    goals: [{ item: 'birthday cake', count: 16 }],
    moves: 36,
  },
  // T-0825: recipes of three and four ingredients, lined up in a row or column. Checked against production 18 Dec 2026.
  {
    id: 'pickles',
    title: 'Pickles',
    base: ['cucumber', 'vinegar', 'salt', 'rock'],
    recipes: [{ parts: ['cucumber', 'salt', 'vinegar'], makes: 'pickle' }],
    goals: [{ item: 'pickle', count: 18 }],
    refill: 0.3,
    moves: 16,
  },
  {
    id: 'gunpowder',
    title: 'Gunpowder',
    base: ['wood', 'kiln', 'saltpetre', 'sulfur'],
    recipes: [
      { parts: ['kiln', 'wood'], makes: 'charcoal' },
      { parts: ['charcoal', 'saltpetre', 'sulfur'], makes: 'gunpowder' },
    ],
    goals: [{ item: 'gunpowder', count: 16 }],
    refill: 0.2,
    moves: 20,
  },
  {
    id: 'bread',
    title: 'Bread',
    base: ['rock', 'wood', 'wheat', 'water', 'oven'],
    recipes: [
      { parts: ['rock', 'wood'], makes: 'mill' },
      { parts: ['mill', 'wheat'], makes: 'flour' },
      { parts: ['flour', 'oven', 'water'], makes: 'bread' },
    ],
    goals: [{ item: 'bread', count: 10 }],
    moves: 20,
  },
  {
    id: 'cafe',
    title: 'Café',
    base: ['tea leaves', 'coffee beans', 'water', 'kettle', 'rock'],
    recipes: [
      { parts: ['kettle', 'tea leaves', 'water'], makes: 'tea' },
      { parts: ['coffee beans', 'kettle', 'water'], makes: 'coffee' },
    ],
    goals: [
      { item: 'tea', count: 10 },
      { item: 'coffee', count: 10 },
    ],
    refill: 0.3,
    moves: 38,
  },
  {
    id: 'sandwich',
    title: 'Sandwich',
    base: ['milk', 'salt', 'churn', 'bread'],
    recipes: [
      { parts: ['milk', 'salt'], makes: 'cheese' },
      { parts: ['churn', 'milk'], makes: 'butter' },
      { parts: ['bread', 'butter', 'cheese'], makes: 'sandwich' },
    ],
    goals: [{ item: 'sandwich', count: 10 }],
    moves: 21,
  },
  {
    id: 'brewery',
    title: 'Brewery',
    base: ['barley', 'water', 'yeast', 'barrel'],
    recipes: [
      { parts: ['barley', 'water'], makes: 'malt' },
      { parts: ['barrel', 'malt', 'water', 'yeast'], makes: 'beer' },
    ],
    goals: [{ item: 'beer', count: 12 }],
    moves: 14,
  },
  {
    id: 'pancakes',
    title: 'Pancakes',
    base: ['rock', 'wood', 'wheat', 'egg', 'milk', 'frying pan'],
    recipes: [
      { parts: ['rock', 'wood'], makes: 'mill' },
      { parts: ['mill', 'wheat'], makes: 'flour' },
      { parts: ['egg', 'flour', 'frying pan', 'milk'], makes: 'pancake' },
    ],
    goals: [{ item: 'pancake', count: 8 }],
    moves: 22,
  },
];
