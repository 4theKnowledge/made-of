/**
 * "Added <date>" (T-0792): items.live_at flows through the snapshot to the
 * Explore view as addedAt, and launch content (no live_at) has none.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../data/load";
import { toRows } from "../data/rows";
import { buildSnapshot } from "./snapshot";
import { buildCodeMap } from "./codes";
import { buildClosedSet } from "./link";
import { makeLiveSnapshot, setLiveSnapshotForTesting } from "./live";
import { getExploreView } from "./explore";

const LIVE_AT = new Date("2026-12-14T09:30:00Z");
let dated = "";
let undated = "";

beforeAll(() => {
  const rows = toRows(loadKnowledgeBase());
  const [first, second] = rows.items;
  first.liveAt = LIVE_AT;
  second.liveAt = null;
  dated = first.slug;
  undated = second.slug;
  const snapshot = buildSnapshot(rows);
  setLiveSnapshotForTesting(
    makeLiveSnapshot({
      snapshot,
      itemCodes: buildCodeMap([...snapshot.nodes.values()].map((n) => n.slug), "test-seed"),
      linkCodes: buildCodeMap(
        rows.links.map((l) => l.id).filter((id): id is string => Boolean(id)),
        "test-seed:links",
      ),
      closed: buildClosedSet(snapshot),
      kindPictograms: new Map(),
      version: 1,
    }),
  );
});

describe("addedAt (T-0792)", () => {
  it("an item's live_at reaches its Explore view as ISO", async () => {
    expect((await getExploreView(dated, { includeCanary: true }))?.addedAt).toBe(LIVE_AT.toISOString());
  });

  it("launch content has no date", async () => {
    expect((await getExploreView(undated, { includeCanary: true }))?.addedAt).toBeNull();
  });
});
