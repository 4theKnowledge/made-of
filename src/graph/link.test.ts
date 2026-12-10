import { describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../data/load";
import { toRows } from "../data/rows";
import { buildSnapshot } from "./snapshot";
import {
  buildClosedSet,
  checkLinkPath,
  freeplayPar,
  generatePuzzle,
  scoreLinkFinish,
  shortestPathClosed,
} from "./link";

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
    const par = freeplayPar(snap, id("hydrogen"), id("water"), closed);
    expect(par).not.toBeNull();
    expect(par!).toBeGreaterThan(0);
  });

  it("returns null for identical start and goal", () => {
    const waterId = id("water");
    expect(freeplayPar(snap, waterId, waterId, closed)).toBeNull();
  });

  it("returns null when either item is unknown", () => {
    expect(freeplayPar(snap, "nonsense-xyz", id("water"), closed)).toBeNull();
    expect(freeplayPar(snap, id("water"), "nonsense-xyz", closed)).toBeNull();
  });

  it("lets endpoints be closed hubs even though intermediates can't", () => {
    const closedList = [...closed];
    const anyHub = closedList.find(
      (nid) => snap.nodes.get(nid)?.tier !== "F",
    );
    expect(anyHub).toBeDefined();
    const par = freeplayPar(snap, anyHub!, id("water"), closed);
    if (par === null) {
      const alt = freeplayPar(snap, anyHub!, id("hydrogen"), closed);
      expect(alt).not.toBeNull();
    } else {
      expect(par).toBeGreaterThan(0);
    }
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
