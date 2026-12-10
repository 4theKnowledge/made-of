/**
 * Taxonomy: tiers, item kinds, link types and confidence.
 *
 * The vocabularies mirror the Postgres enums in src/db/schema.ts, which
 * stay the source of truth for the database. `src/db/core-vocab.test.ts`
 * fails if the two drift apart.
 *
 * Note: KIND is a hardcoded label fallback for the 12 originally-seeded
 * kinds. The authoritative set lives in the `kinds` table; admin-managed.
 * Prefer DB-fetched labels when possible.
 */

/** Tiers, lowest first (`tier` enum). */
export const TIERS = ["F", "N", "M", "C", "P", "S"] as const;
export type Tier = (typeof TIERS)[number];

/** Kind codes are admin-managed (the `kinds` table), so a plain string. */
export type ItemKind = string;

/** Link types (`link_type` enum): made from, made with, needs, comes
 *  from, evolved from. */
export const LINK_TYPES = ["f", "w", "n", "s", "e"] as const;
export type LinkType = (typeof LINK_TYPES)[number];

/** Link confidence (`confidence` enum), strongest first. */
export const CONFIDENCES = ["established", "strong", "debated", "hypothesis"] as const;
export type Confidence = (typeof CONFIDENCES)[number];

export const TIER: Record<Tier, { name: string; var: string }> = {
  F: { name: "Fundamental", var: "--tF" },
  N: { name: "Natural", var: "--tN" },
  M: { name: "Material", var: "--tM" },
  C: { name: "Component", var: "--tC" },
  P: { name: "Product", var: "--tP" },
  S: { name: "System", var: "--tS" },
};

export const TIER_ORDER: Tier[] = ["F", "N", "M", "C", "P", "S"];

/** Combine points per tier: a recipe's base score and the order "best
 *  item" picks use. Unknown tiers count as M (2) at the call sites. */
export const TIER_VALUE: Record<string, number> = {
  F: 1,
  N: 1,
  M: 2,
  C: 3,
  P: 4,
  S: 5,
};

export const KIND: Record<ItemKind, string> = {
  cosmic: "Cosmic",
  element: "Element",
  mineral: "Mineral",
  living: "Living",
  substance: "Substance",
  food: "Food",
  energy: "Energy",
  part: "Part",
  object: "Object",
  tool: "Tool",
  place: "Place",
  information: "Information",
};

/** CSS var reference for the tier's ink colour. */
export function tierColor(t: Tier) {
  return `var(${TIER[t].var})`;
}

/** Capitalise the first letter — the prototype's `cap` helper. */
export function cap(s: string): string {
  if (!s) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}
