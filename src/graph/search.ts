/**
 * Item search over the live snapshot: name prefix matches first, then
 * substring matches, at most `max` live non-canary items, codes only (no
 * uuids). Framework-free so the Next route and apps/server share it (T-0540).
 */

import type { LiveSnapshot } from "./live";
import type { GraphNode } from "./types";
import { isNewNode } from "./newness";

export interface SearchHit {
  code: string;
  name: string;
  slug: string;
  tier: string;
  kind: string;
  symbol: string | null;
  /** Recently live (T-0795); omitted otherwise. */
  isNew?: true;
}

export const SEARCH_MAX_RESULTS = 10;

/** `q` is the raw query; under two characters (trimmed) matches nothing. */
export function searchLive(
  live: LiveSnapshot,
  rawQuery: string,
  max = SEARCH_MAX_RESULTS,
  now = Date.now(),
): SearchHit[] {
  const q = rawQuery.trim().toLowerCase();
  if (q.length < 2) return [];

  const results: SearchHit[] = [];
  const push = (node: GraphNode) => {
    const code = live.itemCodes.toCode(node.slug);
    if (!code) return;
    results.push({
      code,
      name: node.name,
      slug: node.slug,
      tier: node.tier,
      kind: node.kind,
      symbol: node.symbol,
      ...(isNewNode(node, now) ? { isNew: true as const } : {}),
    });
  };

  // Pass 1: prefix match on name.
  for (const node of live.snapshot.nodes.values()) {
    if (node.isCanary) continue;
    if (node.name.toLowerCase().startsWith(q)) {
      push(node);
      if (results.length >= max) break;
    }
  }
  // Pass 2: substring match, excluding already-collected.
  if (results.length < max) {
    const have = new Set(results.map((r) => r.name));
    for (const node of live.snapshot.nodes.values()) {
      if (node.isCanary) continue;
      if (have.has(node.name)) continue;
      if (node.name.toLowerCase().includes(q)) {
        push(node);
        if (results.length >= max) break;
      }
    }
  }
  return results;
}
