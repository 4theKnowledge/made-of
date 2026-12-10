import type { Tier } from '@/constants/theme';

export interface DemoItem {
  name: string;
  tier: Tier;
  kind: string;
  symbol: string | null;
}

/**
 * The items the welcome demos draw, copied from the seed
 * (src/data/items.data.ts). The app has no slug lookup and these are fixed
 * teaching examples, so they're bundled; pictograms still come from the
 * API like every other tile. Never put a daily puzzle's items here.
 */
const LIST: DemoItem[] = [
  // The hero chain (web home CHAIN_DEFS, from the big bang).
  { name: 'big bang', tier: 'F', kind: 'cosmic', symbol: null },
  { name: 'hydrogen', tier: 'F', kind: 'element', symbol: 'H' },
  { name: 'helium', tier: 'F', kind: 'element', symbol: 'He' },
  { name: 'lithium', tier: 'F', kind: 'element', symbol: 'Li' },
  { name: 'star', tier: 'F', kind: 'cosmic', symbol: null },
  { name: 'silicon', tier: 'F', kind: 'element', symbol: 'Si' },
  { name: 'oxygen', tier: 'F', kind: 'element', symbol: 'O' },
  { name: 'iron', tier: 'F', kind: 'element', symbol: 'Fe' },
  { name: 'rock', tier: 'N', kind: 'mineral', symbol: null },
  { name: 'quartz', tier: 'N', kind: 'mineral', symbol: null },
  { name: 'water', tier: 'N', kind: 'mineral', symbol: null },
  { name: 'sand', tier: 'N', kind: 'mineral', symbol: null },
  { name: 'soda ash', tier: 'M', kind: 'substance', symbol: null },
  { name: 'limestone', tier: 'N', kind: 'mineral', symbol: null },
  { name: 'glass', tier: 'M', kind: 'substance', symbol: null },
  { name: 'plastic', tier: 'M', kind: 'substance', symbol: null },
  { name: 'copper wire', tier: 'M', kind: 'substance', symbol: null },
  { name: 'screen', tier: 'C', kind: 'part', symbol: null },
  { name: 'microchip', tier: 'C', kind: 'part', symbol: null },
  { name: 'battery', tier: 'C', kind: 'part', symbol: null },
  { name: 'smartphone', tier: 'P', kind: 'object', symbol: null },
  // Combine (rock + water = clay, as on the web's Combine card).
  { name: 'clay', tier: 'N', kind: 'mineral', symbol: null },
  { name: 'wood', tier: 'M', kind: 'substance', symbol: null },
  { name: 'soil', tier: 'N', kind: 'living', symbol: null },
  // Link: wheat -> flour -> bread -> sandwich, and their neighbours.
  { name: 'wheat', tier: 'N', kind: 'living', symbol: null },
  { name: 'flour', tier: 'M', kind: 'food', symbol: null },
  { name: 'bread', tier: 'P', kind: 'food', symbol: null },
  { name: 'sandwich', tier: 'P', kind: 'food', symbol: null },
  { name: 'grass', tier: 'N', kind: 'living', symbol: null },
  { name: 'straw', tier: 'M', kind: 'substance', symbol: null },
  { name: 'soy sauce', tier: 'P', kind: 'food', symbol: null },
  { name: 'mill', tier: 'P', kind: 'tool', symbol: null },
  { name: 'cake', tier: 'P', kind: 'food', symbol: null },
  { name: 'pasta', tier: 'P', kind: 'food', symbol: null },
  { name: 'yeast', tier: 'N', kind: 'living', symbol: null },
  { name: 'salt', tier: 'M', kind: 'food', symbol: null },
  { name: 'oven', tier: 'P', kind: 'tool', symbol: null },
  { name: 'cheese', tier: 'P', kind: 'food', symbol: null },
  { name: 'butter', tier: 'P', kind: 'food', symbol: null },
];

export const DEMO_ITEMS: Record<string, DemoItem> = Object.fromEntries(LIST.map((i) => [i.name, i]));

export function demoItem(name: string): DemoItem {
  const it = DEMO_ITEMS[name];
  if (!it) throw new Error(`welcome demo item missing: ${name}`);
  return it;
}
