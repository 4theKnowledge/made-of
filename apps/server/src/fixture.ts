/**
 * The in-memory live snapshot the server's unit tests run against: the
 * seed knowledge base plus canaries, codes from a fixed seed, no database.
 */

import { loadKnowledgeBase } from "@/data/load";
import { toRows } from "@/data/rows";
import { buildCanaryLinks } from "@/data/canaries";
import { buildSnapshot } from "@/graph/snapshot";
import { buildCodeMap } from "@/graph/codes";
import { buildClosedSet } from "@/graph/link";
import { makeLiveSnapshot, type LiveSnapshot } from "@/graph/live";

export function buildFixture(): LiveSnapshot {
  const rows = toRows(loadKnowledgeBase());
  rows.links.push(...buildCanaryLinks(rows.itemIdBySlug).links);
  const snapshot = buildSnapshot(rows);
  return makeLiveSnapshot({
    snapshot,
    itemCodes: buildCodeMap([...snapshot.nodes.values()].map((n) => n.slug), "test-seed"),
    linkCodes: buildCodeMap(
      rows.links.map((l) => l.id).filter((id): id is string => Boolean(id)),
      "test-seed:links",
    ),
    closed: buildClosedSet(snapshot),
    kindPictograms: new Map([["mineral", "<path d='M0 0'/>"]]),
    version: 7,
  });
}
