/**
 * The Directory (T-0563): every live item, A to Z, as names and tiles. One
 * loader for the web's /directory page and GET /api/items/directory (the
 * app's Directory screen), so the two can't drift.
 *
 * The live snapshot already holds only `status = 'live'` items; canaries are
 * dropped here (they appear in API neighbourhoods only, never on a public
 * list). No links: a list of names isn't the graph.
 */

import type { z } from "zod";
import type { ItemsDirectory } from "@made-of/contract/items";
import type { LiveSnapshot } from "./live";
import { isNewNode } from "./newness";

export type DirectoryView = z.infer<(typeof ItemsDirectory)["response"]>;
export type DirectoryEntry = DirectoryView["items"][number];

export function directoryOf(live: LiveSnapshot, now = Date.now()): DirectoryView {
  const items: DirectoryEntry[] = [];
  for (const node of live.snapshot.nodes.values()) {
    if (node.isCanary) continue;
    const code = live.itemCodes.toCode(node.slug);
    if (!code) continue;
    items.push({
      code,
      slug: node.slug,
      name: node.name,
      tier: node.tier,
      kind: node.kind,
      symbol: node.symbol ?? null,
      // Recently live (T-0795); omitted otherwise.
      ...(isNewNode(node, now) ? { isNew: true } : {}),
    });
  }
  items.sort((a, b) => a.name.localeCompare(b.name));
  return { items };
}
