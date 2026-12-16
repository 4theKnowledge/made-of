/**
 * Recipe match's starter levels (T-0818). Every recipe is a live two-
 * ingredient recipe in the knowledge base (checked against production,
 * 16 Dec 2026). A level has no hub item (one that pairs with most of
 * the others): a fresh board may hold no pair, so a hub would fill it, and every item is live. About 20 recipes in all: the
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
    ] as const
  ).map(([name, tier, kind]) => [name, { name, tier, kind }]),
);

/**
 * Budgets sit a couple of moves above what the test bot (takes the hint
 * every move) needs in 80 games of 100 (T-0820), so a level asks for some
 * thought without being a wall. Levels whose base items pair with each
 * other directly (Glassworks, Spinning) carry a filler item that pairs
 * with nothing, or falling tiles cascade through the whole goal.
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
    goals: [{ item: 'brick', count: 12 }],
    moves: 18,
  },
  {
    id: 'gloves',
    title: 'Gloves',
    base: ['cow', 'salt', 'thread', 'water'],
    recipes: [
      { a: 'cow', b: 'salt', makes: 'leather' },
      { a: 'leather', b: 'thread', makes: 'gloves' },
    ],
    goals: [{ item: 'gloves', count: 12 }],
    moves: 18,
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
    goals: [{ item: 'pasta', count: 10 }],
    moves: 15,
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
      { item: 'jar', count: 4 },
      { item: 'window', count: 8 },
    ],
    moves: 22,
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
      { item: 'thread', count: 6 },
      { item: 'rope', count: 6 },
    ],
    moves: 26,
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
    goals: [{ item: 'knitting needles', count: 6 }],
    moves: 30,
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
    goals: [{ item: 'chocolate', count: 12 }],
    moves: 17,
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
    goals: [{ item: 'soap', count: 8 }],
    moves: 26,
  },
];
