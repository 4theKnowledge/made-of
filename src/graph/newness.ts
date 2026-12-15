/**
 * What's new (T-0795): items that went live recently, from the snapshot's
 * GraphNode.liveAt (items.live_at, set by a trigger on first publish,
 * T-0792). Pure: a filter and a sort over the nodes, no database query.
 * Never used by Combine, where a New mark would hint at recent content.
 */

import type { GraphNode } from "./types";

/** How long an item carries its New tag. */
export const NEW_TAG_DAYS = 14;
/** How far back Play's "New this week" looks. */
export const NEW_WEEK_DAYS = 7;
/** At most this many items in "New this week". */
export const NEW_WEEK_MAX = 6;

const DAY_MS = 24 * 60 * 60 * 1000;

function liveFor(node: GraphNode, now: number): number | null {
  if (!node.liveAt) return null;
  const at = Date.parse(node.liveAt);
  return Number.isNaN(at) ? null : now - at;
}

/** True while an item is within NEW_TAG_DAYS of going live. */
export function isNewNode(node: GraphNode, now = Date.now()): boolean {
  const age = liveFor(node, now);
  return age !== null && age >= 0 && age <= NEW_TAG_DAYS * DAY_MS;
}

/** Items live within NEW_WEEK_DAYS, newest first, canaries out. */
export function newThisWeek(nodes: Iterable<GraphNode>, now = Date.now(), max = NEW_WEEK_MAX): GraphNode[] {
  const recent: GraphNode[] = [];
  for (const node of nodes) {
    if (node.isCanary) continue;
    const age = liveFor(node, now);
    if (age !== null && age >= 0 && age <= NEW_WEEK_DAYS * DAY_MS) recent.push(node);
  }
  return recent.sort((a, b) => Date.parse(b.liveAt!) - Date.parse(a.liveAt!) || a.name.localeCompare(b.name)).slice(0, max);
}
