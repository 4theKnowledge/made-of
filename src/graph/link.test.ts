import { describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../data/load";
import { toRows } from "../data/rows";
import { buildSnapshot } from "./snapshot";
import {
  bfsOpen,
  bfsOpenFiltered,
  buildClosedSet,
  checkLinkPath,
  freeplayPair,
  freeplayPar,
  generatePuzzle,
  isLegalMove,
  linkClosed,
  nextHint,
  scoreLinkFinish,
  shortestPathClosed,
} from "./link";
import { distancesFrom } from "./snapshot";

const rows = toRows(loadKnowledgeBase());
const snap = buildSnapshot(rows);
const closed = buildClosedSet(snap);

const id = (slug: string): string => {
  const n = snap.bySlug.get(slug);
  if (!n) throw new Error(`missing node for slug ${slug}`);
  return n.id;
};

describe("freeplayPar", () => {
  it("returns a positive distance for a solvable pair", () => {
    // A daily pair: open ends, so free play takes it too, with the same par.
    const daily = generatePuzzle(snap, closed, "2026-12-10");
    expect(freeplayPar(snap, daily.startId, daily.goalId, closed)).toBe(daily.par);
  });

  it("returns null for identical start and goal", () => {
    const waterId = id("water");
    expect(freeplayPar(snap, waterId, waterId, closed)).toBeNull();
  });

  it("returns null when either item is unknown", () => {
    expect(freeplayPar(snap, "nonsense-xyz", id("water"), closed)).toBeNull();
    expect(freeplayPar(snap, id("water"), "nonsense-xyz", closed)).toBeNull();
  });

  it("returns null when either end is a closed hub (T-0556)", () => {
    const hub = [...closed].find((nid) => snap.nodes.get(nid)?.tier !== "F")!;
    const open = [...snap.nodes.keys()].find((nid) => !closed.has(nid) && nid !== hub)!;
    expect(freeplayPar(snap, hub, open, closed)).toBeNull();
    expect(freeplayPar(snap, open, hub, closed)).toBeNull();
  });
});

describe("free play: one closed-hub rule for par, hints, give-up and moves (T-0556)", () => {
  const ESTABLISHED = new Set(["established", "strong"] as const);
  const sortedIds = [...snap.nodes.keys()].filter((n) => !closed.has(n)).sort();

  /** Follow hints from start to goal the way the hint route does. */
  function walkHints(start: string, goal: string): string[] {
    const rule = linkClosed(closed, start, goal);
    const path = [start];
    for (let i = 0; i < 40 && path.at(-1) !== goal; i++) {
      const from = path.at(-1)!;
      const hint = nextHint(snap, rule, from, goal);
      expect(hint, `a hint from ${snap.nodes.get(from)!.slug}`).not.toBeNull();
      expect(isLegalMove(snap, rule, from, hint!)).toBe(true);
      path.push(hint!);
    }
    expect(path.at(-1)).toBe(goal);
    return path;
  }

  /** The first open pair (by id) that `pick` accepts. */
  function findPair(pick: (a: string, b: string) => boolean): { start: string; goal: string } {
    for (const a of sortedIds) {
      for (const b of sortedIds) if (a !== b && pick(a, b)) return { start: a, goal: b };
    }
    throw new Error("no pair in the seed");
  }

  // Open ends, but the shortest route ignoring hubs runs through one, so the
  // real route has to go round it.
  const detour = (() => {
    const cache = new Map<string, [Map<string, number>, Map<string, number>]>();
    return findPair((a, b) => {
      if (!cache.has(a)) cache.set(a, [distancesFrom(snap, a), bfsOpen(snap, a, closed)]);
      const [free, walled] = cache.get(a)!;
      const d = walled.get(b);
      return d !== undefined && d >= 3 && d <= 6 && free.get(b)! < d;
    });
  })();

  it("a pair routed round a hub gets a hint every step, reaching the goal in exactly par", () => {
    const check = freeplayPair(snap, closed, detour.start, detour.goal);
    expect(check.ok).toBe(true);
    const par = check.ok ? check.par : -1;
    expect(walkHints(detour.start, detour.goal).length - 1).toBe(par);
    const shown = shortestPathClosed(
      snap,
      linkClosed(closed, detour.start, detour.goal),
      detour.start,
      detour.goal,
    )!;
    expect(shown.length - 1).toBe(par);
    expect(shown.slice(1, -1).some((s) => closed.has(s.id))).toBe(false);
    expect(checkLinkPath(snap, closed, detour.start, detour.goal, shown.map((s) => s.id))).toBe(par);
  });

  it("par counts every link, like the daily, even when the well-established route is longer", () => {
    // A pair whose shortest route uses a debated or hypothesis link: par
    // must still be what hints and "show the way" walk.
    const cache = new Map<string, [Map<string, number>, Map<string, number>]>();
    const pair = findPair((a, b) => {
      if (!cache.has(a)) {
        cache.set(a, [bfsOpen(snap, a, closed), bfsOpenFiltered(snap, a, closed, ESTABLISHED)]);
      }
      const [all, strong] = cache.get(a)!;
      const d = all.get(b);
      return d !== undefined && d <= 6 && strong.has(b) && strong.get(b)! > d;
    });
    const check = freeplayPair(snap, closed, pair.start, pair.goal);
    expect(check).toEqual({ ok: true, par: bfsOpen(snap, pair.start, closed).get(pair.goal) });
    expect(walkHints(pair.start, pair.goal).length - 1).toBe(check.ok ? check.par : -1);
  });

  it("refuses a closed hub as start or goal", () => {
    const hub = [...closed].find((nid) => snap.nodes.get(nid)?.tier !== "F")!;
    const fundamental = [...closed].find((nid) => snap.nodes.get(nid)?.tier === "F")!;
    for (const h of [hub, fundamental]) {
      expect(freeplayPair(snap, closed, h, detour.goal)).toEqual({ ok: false, error: "closed_hub" });
      expect(freeplayPair(snap, closed, detour.start, h)).toEqual({ ok: false, error: "closed_hub" });
    }
    if (snap.bySlug.has("water") && closed.has(id("water"))) {
      expect(freeplayPair(snap, closed, id("water"), id("tofu"))).toEqual({
        ok: false,
        error: "closed_hub",
      });
    }
  });

  it("refuses the same item and an unknown one", () => {
    expect(freeplayPair(snap, closed, detour.start, detour.start)).toEqual({ ok: false, error: "same_item" });
    expect(freeplayPair(snap, closed, "nonsense-xyz", detour.goal)).toEqual({ ok: false, error: "not_found" });
  });

  it("the rule opens only the two ends", () => {
    const hub = [...closed][0];
    const rule = linkClosed(closed, hub, detour.goal);
    expect(rule.has(hub)).toBe(false);
    expect(rule.size).toBe(closed.size - 1);
    expect(closed.has(hub)).toBe(true);
  });
});

describe("checkLinkPath (T-0471)", () => {
  // A real daily pair: its goal is open and reachable by construction.
  const daily = generatePuzzle(snap, closed, "2026-12-10");
  const start = daily.startId;
  const goal = daily.goalId;
  const best = shortestPathClosed(snap, closed, start, goal)!.map((s) => s.id);

  it("accepts a shortest path and counts its moves", () => {
    expect(best.length - 1).toBe(daily.par);
    expect(checkLinkPath(snap, closed, start, goal, best)).toBe(best.length - 1);
  });

  it("accepts a detour that steps out and back", () => {
    const a = best[0];
    const b = best[1];
    const detour = [a, b, a, ...best.slice(1)];
    expect(checkLinkPath(snap, closed, start, goal, detour)).toBe(detour.length - 1);
  });

  it("rejects paths that don't start at the start or end at the goal", () => {
    expect(checkLinkPath(snap, closed, start, goal, best.slice(1))).toBeNull();
    expect(checkLinkPath(snap, closed, start, goal, best.slice(0, -1))).toBeNull();
    expect(checkLinkPath(snap, closed, start, goal, [start])).toBeNull();
  });

  it("rejects a jump between items that aren't linked", () => {
    const far = [...snap.nodes.keys()].find(
      (n) => n !== goal && !snap.nodes.get(start)!.neighbours.includes(n) && !closed.has(n),
    )!;
    expect(checkLinkPath(snap, closed, start, goal, [start, far, goal])).toBeNull();
  });

  it("rejects stepping through a closed hub, but allows a closed goal", () => {
    const hub = [...closed].find((h) =>
      snap.nodes.get(start)!.neighbours.includes(h),
    );
    if (hub) {
      expect(checkLinkPath(snap, closed, start, goal, [start, hub, goal])).toBeNull();
      expect(checkLinkPath(snap, closed, start, hub, [start, hub])).toBe(1);
    }
  });
});

describe("scoreLinkFinish (T-0508)", () => {
  it("ranks a finish whose every move was tallied, scored from the tally", () => {
    expect(scoreLinkFinish({ moves: 5, hints: 2 }, 5)).toEqual({ moves: 5, hints: 2, ranked: true });
  });

  it("counts undone moves: a tally above the route length is the score", () => {
    expect(scoreLinkFinish({ moves: 9, hints: 0 }, 5)).toEqual({ moves: 9, hints: 0, ranked: true });
  });

  it("never ranks a route the server didn't see played", () => {
    // A path learned from a signed-out give-up, finished with no moves.
    expect(scoreLinkFinish({ moves: 0, hints: 0 }, 5)).toEqual({ moves: 5, hints: 0, ranked: false });
    // Solved partly signed out, then signed in: banked at the route length.
    expect(scoreLinkFinish({ moves: 2, hints: 1 }, 5)).toEqual({ moves: 5, hints: 1, ranked: false });
  });
});
