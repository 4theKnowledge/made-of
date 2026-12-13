import { describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../../data/load";
import { toRows } from "../../data/rows";
import { buildSnapshot } from "../../graph/snapshot";
import { buildThemeBundle } from "../data";
import {
  buildManifest,
  computeDifficulty,
  difficultyKey,
  type DifficultyMap,
  effectiveTurns,
  endgameOnlyOutputs,
  isReachable,
  isSolvable,
  kNeighbourhood,
  poolStats,
  precursorDistance,
  prepareManifestPool,
  precursorOverlap,
  reachableOutputs,
  resolveManifestPool,
  simulateReachable,
  splitBands,
  UnreachablePin,
} from "../manifest-solver";

const snapshot = buildSnapshot(toRows(loadKnowledgeBase()));
const bundle = buildThemeBundle(snapshot, "everything");

describe("isReachable", () => {
  it("every base ingredient is trivially reachable", () => {
    const cache = new Map<string, boolean>();
    for (const id of bundle.base) {
      expect(isReachable(id, bundle, cache)).toBe(true);
    }
  });

  it("a totally-unrelated id is unreachable", () => {
    expect(isReachable("made-of-nothing-xyz", bundle)).toBe(false);
  });

  it("the everything bundle has a healthy reachable pool for manifest sampling", () => {
    // We only need ~50 reachable items for a size-8 manifest to have
    // genuine variety day over day. In practice the current data has
    // 300+ reachable outputs — plenty of headroom. Threshold is a
    // smoke test, not a content quality gate.
    const outs = reachableOutputs(bundle);
    expect(outs.length).toBeGreaterThan(50);
  });

  it("matches a forward fixpoint closure from every non-terminal item (T-0379, T-0391)", () => {
    const known = new Set<string>([...bundle.base, ...bundle.ingredients]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const r of bundle.recipes) {
        if (!known.has(r.out) && r.all.every((x) => known.has(x))) {
          known.add(r.out);
          changed = true;
        }
      }
    }
    for (const id of bundle.outputs) {
      expect(isReachable(id, bundle)).toBe(known.has(id));
    }
  });

  it("is not poisoned by recipe cycles (T-0379)", () => {
    // b ← a+c, c ← b (cycle), c ← base. The old recursive walk visited
    // c via b's recipe first, hit the cycle, and cached c = false.
    const r = (out: string, all: string[]) =>
      ({ out, all, with: [], band: 1, lvl: 0 }) as unknown as (typeof bundle.recipes)[number];
    const tiny = {
      ...bundle,
      base: ["a", "x"],
      recipes: [r("b", ["a", "c"]), r("c", ["b"]), r("c", ["x", "x"])],
      outputs: new Set(["b", "c"]),
    } as typeof bundle;
    expect(isReachable("b", tiny)).toBe(true);
    expect(isReachable("c", tiny)).toBe(true);
  });
});

describe("resolveManifestPool", () => {
  it("returns the intersection of pool members and bundle outputs, sorted", () => {
    const some = [...bundle.outputs].slice(0, 5);
    const unrelated = ["bogus-id-1", "bogus-id-2"];
    const got = resolveManifestPool([...some, ...unrelated], bundle);
    expect(got).toEqual([...some].sort());
  });
});

describe("simulateReachable", () => {
  it("returns 0 for an empty manifest", () => {
    expect(simulateReachable([], bundle, "everything", "2026-11-08", 100)).toBe(0);
  });

  it("gives up and returns null for a manifest with an unreachable member", () => {
    // Pure invented id — the solver will never produce it. The greedy
    // player cycles until the budget runs out, then returns null.
    const got = simulateReachable(
      ["totally-made-up-item-abc"],
      bundle,
      "everything",
      "2026-11-08",
      40,
    );
    expect(got).toBeNull();
  });
});

// Measuring every output takes minutes; tests measure a fixed subset
// once (every 8th reachable output) and build against that.
const subset = reachableOutputs(bundle).filter((_, i) => i % 8 === 0);
let subsetDifficulty: DifficultyMap | null = null;
function difficulty(): DifficultyMap {
  subsetDifficulty ??= computeDifficulty(bundle, "everything", subset);
  return subsetDifficulty;
}

describe("difficulty entries", () => {
  it("isSolvable / effectiveTurns penalise unreliable items", () => {
    expect(isSolvable({ solved: 0, seeds: 6, turns: null })).toBe(false);
    expect(effectiveTurns({ solved: 0, seeds: 6, turns: null })).toBeNull();
    expect(effectiveTurns({ solved: 6, seeds: 6, turns: 60 })).toBe(60);
    expect(effectiveTurns({ solved: 3, seeds: 6, turns: 60 })).toBe(120);
  });

  it(
    "measures a solve rate per item (T-0380)",
    () => {
      const d = difficulty();
      expect(d.size).toBe(subset.length);
      for (const e of d.values()) {
        expect(e.solved).toBeGreaterThanOrEqual(0);
        expect(e.solved).toBeLessThanOrEqual(e.seeds);
        expect(e.turns === null).toBe(e.solved === 0);
      }
      // The old single-seed gate kept ~12% of the pool; the multi-seed
      // rate should keep well over a third of a reachable sample.
      const usable = [...d.values()].filter(isSolvable).length;
      expect(usable / d.size).toBeGreaterThan(0.35);
    },
    300_000,
  );

  it("difficultyKey changes when the recipe set changes", () => {
    const k1 = difficultyKey(bundle, "everything");
    const trimmed = { ...bundle, recipes: bundle.recipes.slice(1) } as typeof bundle;
    expect(difficultyKey(trimmed, "everything")).not.toBe(k1);
    expect(difficultyKey(bundle, "everything")).toBe(k1);
  });
});

describe("splitBands (T-0383)", () => {
  it("puts easier items in core and harder in bonus, excluding unsolvable", () => {
    const d: DifficultyMap = new Map([
      ["a", { solved: 6, seeds: 6, turns: 10 }],
      ["b", { solved: 6, seeds: 6, turns: 20 }],
      ["c", { solved: 6, seeds: 6, turns: 30 }],
      ["d", { solved: 3, seeds: 6, turns: 40 }],
      ["e", { solved: 1, seeds: 6, turns: 50 }],
      ["x", { solved: 0, seeds: 6, turns: null }],
    ]);
    const { core, bonus } = splitBands(["a", "b", "c", "d", "e", "x"], d);
    expect(core).toEqual(["a", "b", "c"]);
    expect(bonus).toEqual(["d", "e"]);
  });
});

describe("buildManifest", () => {
  it("throws UnreachablePin for a pin that cannot be built", () => {
    expect(() =>
      buildManifest({
        bundle,
        theme: "everything",
        config: { size: 3, pins: ["totally-made-up-abc"] },
        day: "2026-11-08",
        pool: subset,
        rotation: new Map(),
        difficulty: new Map(),
      }),
    ).toThrow(UnreachablePin);
  });

  it(
    "builds a verified core plus a disjoint bonus row from the harder band",
    () => {
      const d = difficulty();
      const input = {
        bundle,
        theme: "everything" as const,
        config: { size: 3, bonusSize: 2, partnerBias: 0.3 },
        day: "2026-11-08",
        pool: subset,
        rotation: new Map<string, number>(),
        difficulty: d,
      };
      const result = buildManifest(input);
      expect(result.manifest.length).toBeGreaterThanOrEqual(2);
      expect(result.manifest.length).toBeLessThanOrEqual(3);
      expect(result.turnsToSolve).toBeGreaterThan(0);
      const { core, bonus } = splitBands(subset, d);
      for (const id of result.manifest) expect(core).toContain(id);
      expect(result.bonus.length).toBeLessThanOrEqual(2);
      for (const id of result.bonus) {
        expect(bonus).toContain(id);
        expect(result.manifest).not.toContain(id);
      }
      // Deterministic for the same input.
      expect(buildManifest(input)).toEqual(result);
    },
    300_000,
  );

  it(
    "rotation pushes recently served items behind fresh ones",
    () => {
      const d = difficulty();
      const { core } = splitBands(subset, d);
      // Everything but three items was served yesterday.
      const fresh = new Set(core.slice(0, 3));
      const rotation = new Map(core.filter((id) => !fresh.has(id)).map((id) => [id, 1] as const));
      const result = buildManifest({
        bundle,
        theme: "everything",
        config: { size: 2 },
        day: "2026-11-09",
        pool: subset,
        rotation,
        difficulty: d,
      });
      for (const id of result.manifest) expect(fresh.has(id) || result.sampler === "cluster").toBe(true);
    },
    300_000,
  );
});

describe("precursor overlap / kNeighbourhood", () => {
  it("identical ids overlap 1.0 and distance 0", () => {
    const some = [...bundle.outputs][0];
    expect(precursorOverlap(bundle, some, some)).toBe(1);
    expect(precursorDistance(bundle, some, some)).toBe(0);
  });

  it("overlap is in [0,1] and symmetric", () => {
    const outs = [...bundle.outputs].slice(0, 20);
    for (let i = 0; i < outs.length; i++) {
      for (let j = i + 1; j < outs.length; j++) {
        const ab = precursorOverlap(bundle, outs[i], outs[j]);
        const ba = precursorOverlap(bundle, outs[j], outs[i]);
        expect(ab).toBeGreaterThanOrEqual(0);
        expect(ab).toBeLessThanOrEqual(1);
        expect(ab).toBeCloseTo(ba, 10);
      }
    }
  });

  it("kNeighbourhood returns pool sorted by overlap descending", () => {
    const outs = reachableOutputs(bundle);
    const seed = outs[0];
    const n = kNeighbourhood(bundle, seed, outs);
    expect(n.length).toBe(outs.length - 1); // seed itself excluded
    for (let i = 1; i < n.length; i++) {
      expect(n[i - 1].overlap).toBeGreaterThanOrEqual(n[i].overlap);
    }
  });
});

describe("poolStats", () => {
  it("summarises usable / unsolvable items and the bands", () => {
    const d = difficulty();
    const stats = poolStats(subset, d);
    expect(stats.total).toBe(subset.length);
    expect(stats.solvable + stats.unsolvable).toBe(stats.reachable);
    expect(stats.unsolvableIds).toHaveLength(stats.unsolvable);
    expect(stats.coreBand + stats.bonusBand).toBe(stats.solvable);
  }, 300_000);
});

describe("endgame tiles stay out of generated daily lists (T-0736)", () => {
  const endgame = endgameOnlyOutputs(bundle);
  it("finds the items made only by a recipe over 7 parts", () => {
    expect(endgame.size).toBeGreaterThan(0);
    for (const id of endgame) {
      const sizes = bundle.recipes.filter((r) => r.out === id).map((r) => r.all.length);
      expect(Math.min(...sizes)).toBeGreaterThan(7);
    }
  });
  it("leaves them out of both bands, even when every item is solvable", () => {
    const pool = reachableOutputs(bundle);
    const difficulty: DifficultyMap = new Map(pool.map((id) => [id, { seeds: 4, solved: 4, turns: 10 }]));
    const { core, bonus } = prepareManifestPool({ bundle, config: { size: 8 }, pool, difficulty });
    for (const id of endgame) {
      expect(core).not.toContain(id);
      expect(bonus).not.toContain(id);
    }
  });
});

