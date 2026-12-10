import { beforeAll, describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../data/load";
import { toRows } from "../data/rows";
import { buildSnapshot } from "./snapshot";
import { buildCodeMap } from "./codes";
import { makeLiveSnapshot, type LiveSnapshot } from "./live";
import { searchLive, SEARCH_MAX_RESULTS } from "./search";

let live: LiveSnapshot;

function fixture(slugs?: (all: string[]) => string[]): LiveSnapshot {
  const snapshot = buildSnapshot(toRows(loadKnowledgeBase()));
  const all = [...snapshot.nodes.values()].map((n) => n.slug);
  return makeLiveSnapshot({
    snapshot,
    itemCodes: buildCodeMap(slugs ? slugs(all) : all, "test-seed"),
    linkCodes: buildCodeMap([], "test-seed:links"),
    closed: new Set(),
    kindPictograms: new Map(),
    version: 1,
  });
}

const names = (q: string, l = live, max?: number) => searchLive(l, q, max).map((h) => h.name);

beforeAll(() => {
  live = fixture();
});

describe("searchLive", () => {
  it("matches nothing under two characters, after trimming", () => {
    expect(searchLive(live, "")).toEqual([]);
    expect(searchLive(live, " w ")).toEqual([]);
  });

  it("puts name prefix matches before substring matches, case-insensitively", () => {
    const hits = names("  WATER ");
    expect(hits[0]).toBe("water");
    const firstSubstring = hits.findIndex((n) => !n.startsWith("water"));
    if (firstSubstring >= 0) {
      expect(hits.slice(firstSubstring).every((n) => !n.startsWith("water"))).toBe(true);
    }
    expect(hits).toContain("seawater");
  });

  it("returns codes, never more than the cap, from either pass", () => {
    const hits = searchLive(live, "an");
    expect(hits).toHaveLength(SEARCH_MAX_RESULTS);
    for (const h of hits) expect(live.itemCodes.toId(h.code)).toBe(h.slug);
    // A short cap fills from prefix matches alone, then from substrings.
    expect(names("wa", live, 1)).toHaveLength(1);
    expect(names("ater", live, 2)).toHaveLength(2);
  });

  it("skips canary items and items without a code", () => {
    const water = live.snapshot.bySlug.get("water")!;
    water.isCanary = true;
    try {
      expect(names("water")).not.toContain("water");
      expect(names("ater")).not.toContain("water");
    } finally {
      water.isCanary = false;
    }
    const noWater = fixture((all) => all.filter((s) => s !== "water"));
    expect(names("water", noWater)).not.toContain("water");
  });
});
