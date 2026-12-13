import { describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../data/load";
import { toRows } from "../data/rows";
import { explorePicks, isExplorable, EXPLORE_PICKS } from "./explore-pick";
import { buildSnapshot } from "./snapshot";

const nodes = [...buildSnapshot(toRows(loadKnowledgeBase())).nodes.values()];

describe("explorePicks (T-0709)", () => {
  it("gives the same picks for the same day, distinct and explorable", () => {
    const a = explorePicks(nodes, "2026-12-13");
    const b = explorePicks(nodes, "2026-12-13");
    expect(a.map((x) => x.slug)).toEqual(b.map((x) => x.slug));
    expect(a).toHaveLength(EXPLORE_PICKS);
    expect(new Set(a.map((x) => x.slug)).size).toBe(a.length);
    for (const x of a) expect(isExplorable(x)).toBe(true);
  });

  it("changes the first pick from one day to the next", () => {
    expect(explorePicks(nodes, "2026-12-13")[0].slug).not.toBe(explorePicks(nodes, "2026-12-14")[0].slug);
  });

  it("goes through every explorable item before repeating a daily pick", () => {
    const n = nodes.filter(isExplorable).length;
    const firsts = new Set<string>();
    const d0 = Date.parse("2026-01-01T00:00:00Z");
    for (let i = 0; i < n; i++) firsts.add(explorePicks(nodes, new Date(d0 + i * 86_400_000).toISOString().slice(0, 10), 1)[0].slug);
    expect(firsts.size).toBe(n);
  });

  it("never offers a canary or an item without a fact", () => {
    const canary = { ...nodes.find(isExplorable)!, isCanary: true };
    const bare = { ...nodes.filter(isExplorable)[1], fact: "" };
    const picks = explorePicks([canary, bare], "2026-12-13");
    expect(picks).toEqual([]);
  });

  it("returns what there is when fewer items qualify than asked", () => {
    const few = nodes.filter(isExplorable).slice(0, 3);
    expect(explorePicks(few, "2026-12-13")).toHaveLength(3);
  });
});
