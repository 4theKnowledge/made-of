/**
 * Play's "Explore today" (T-0709): one item a day, the same for everyone,
 * plus a few more for the card's Another button. Pure: the caller passes
 * the live nodes, so canaries and drafts never get here.
 *
 * Eligible: not a canary, a fact to show, and made from at least two
 * things (a chain worth opening). Order: by a hash of the slug, so the list
 * is stable while the knowledge base is; day `d` takes entry `d mod N`, so
 * every item comes round once before any repeats. The extras sit far from
 * today in that order, so Another doesn't show the next few days' picks.
 */
import { hashStr } from "./link";
import type { GraphNode } from "./types";

export const EXPLORE_PICKS = 8;

export function isExplorable(node: GraphNode): boolean {
  return !node.isCanary && node.fact.trim().length > 0 && node.up.filter((e) => !e.isCanary).length >= 2;
}

/** Days since 1970-01-01 for a `YYYY-MM-DD` key. */
function dayNumber(day: string): number {
  return Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000);
}

export function explorePicks(nodes: Iterable<GraphNode>, day: string, count = EXPLORE_PICKS): GraphNode[] {
  const pool = [...nodes].filter(isExplorable).sort((a, b) => hashStr(a.slug) - hashStr(b.slug) || a.slug.localeCompare(b.slug));
  const n = pool.length;
  if (n === 0) return [];
  const start = ((dayNumber(day) % n) + n) % n;
  const step = Math.max(1, Math.floor(n / count));
  const out: GraphNode[] = [];
  const seen = new Set<number>();
  for (let k = 0; out.length < Math.min(count, n) && k < n * 2; k++) {
    const i = (start + k * step + Math.floor(k / count)) % n;
    if (seen.has(i)) continue;
    seen.add(i);
    out.push(pool[i]);
  }
  return out;
}
