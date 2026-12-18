import { describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../../data/load";
import { toRows } from "../../data/rows";
import { buildSnapshot } from "../../graph/snapshot";
import { buildThemeBundle } from "../data";
import { dealTray, pickOne, recipeKey, type DealerView } from "../deal";
import { playsInOne, playsInTwo, type Board } from "../match";
import { makeRng } from "../rng";

const snap = buildSnapshot(toRows(loadKnowledgeBase()));
const everything = buildThemeBundle(snap, "everything");

function emptyBoard(size: number): Board {
  return Array(size * size).fill(null);
}

function freshView(size: number, seed: number): DealerView {
  return {
    bundle: everything,
    board: emptyBoard(size),
    tray: [null, null, null],
    size,
    rng: makeRng(seed),
    found: [],
  };
}

describe("pickOne", () => {
  it("returns an item id from the bundle", () => {
    const v = freshView(5, 1);
    const x = pickOne(v);
    expect(x).not.toBeNull();
    expect(everything.ingredients.has(x!) || everything.outputs.has(x!)).toBe(
      true,
    );
  });

  it("is deterministic for a given seed", () => {
    const a = pickOne(freshView(5, 42));
    const b = pickOne(freshView(5, 42));
    expect(a).toBe(b);
  });
});

describe("dealTray", () => {
  it("fills three slots with non-null values on an empty board", () => {
    const v = freshView(5, 100);
    const tray = dealTray(v);
    expect(tray).toHaveLength(3);
    for (const t of tray) expect(t).not.toBeNull();
  });

  it("is deterministic for a given seed", () => {
    const a = dealTray(freshView(5, 7));
    const b = dealTray(freshView(5, 7));
    expect(a).toEqual(b);
  });

  it("guarantees a play within two placements (single tray, empty board)", () => {
    const v = freshView(5, 777);
    const tray = dealTray(v);
    const one = playsInOne(everything, v.board, tray, 5);
    const two = playsInTwo(everything, v.board, tray, 5);
    expect(one || two).toBe(true);
  });
});

describe("1-input recipes don't poison dealer partner selection", () => {
  // The dealer walks `r.all` to find partners for a piled tile; for
  // 1-input recipes that loop yields zero entries, so these recipes
  // naturally contribute nothing. Regression guard: with a board piling
  // a known 1-input ingredient (water), the tray must not end up with
  // nothing-to-do just because 1-input recipes exist in the bundle.
  it("Everything deals a playable tray with water piled on the board", () => {
    const water = snap.bySlug.get("water")?.id;
    expect(water).toBeDefined();
    let successes = 0;
    const trials = 50;
    for (let i = 0; i < trials; i++) {
      const size = 5;
      const board = emptyBoard(size);
      // Pile 3 waters so `heaviestPile` fires and the partner-pool
      // logic is exercised.
      board[0] = water!;
      board[1] = water!;
      board[2] = water!;
      const v: DealerView = {
        bundle: everything,
        found: [],
        board,
        tray: [null, null, null],
        size,
        rng: makeRng(9000 + i),
      };
      const tray = dealTray(v);
      // Every slot filled.
      expect(tray.every((t) => t != null)).toBe(true);
      // None of the slots should be water itself only via a 1-input
      // "recipe" — the partner loop filters those out naturally. Count
      // runs that produce a legal play.
      if (
        playsInOne(everything, v.board, tray, size) ||
        playsInTwo(everything, v.board, tray, size)
      ) {
        successes++;
      }
    }
    // Same bar as the generic bot-sim: at least 98% of trays are
    // playable. If the 1-input filter leaked into partner pools, this
    // would collapse because the dealer would "see" fake partners.
    expect(successes / trials).toBeGreaterThanOrEqual(0.98);
  });
});

describe("dealing guarantee (bot simulation, Everything 6×6)", () => {
  it("≥98% of trays on empty boards have a play within two placements", () => {
    let total = 0;
    let solvable = 0;
    const size = 6;
    for (let i = 0; i < 100; i++) {
      const v: DealerView = {
        bundle: everything,
        found: [],
        board: emptyBoard(size),
        tray: [null, null, null],
        size,
        rng: makeRng(5000 + i),
      };
      const tray = dealTray(v);
      const ok =
        playsInOne(everything, v.board, tray, size) ||
        playsInTwo(everything, v.board, tray, size);
      total++;
      if (ok) solvable++;
    }
    const pct = solvable / total;
    expect(pct).toBeGreaterThanOrEqual(0.98);
  });
});

describe("manifest partner-bias (T-0245)", () => {
  // Pick a simple sub-graph from the Everything bundle: find a 2-input
  // recipe whose output exists in the outputs set so we can declare it
  // the manifest and check the partners surface more often.
  const twoInputRecipe = everything.recipes.find(
    (r) => r.all.length === 2 && r.all.every((x) => everything.base.includes(x)),
  );
  if (!twoInputRecipe) throw new Error("no 2-input base-only recipe found for test");
  const manifestItem = twoInputRecipe.out;
  const partners = twoInputRecipe.all;

  function viewWith(bias: number, seed: number): DealerView {
    return {
      bundle: everything,
      board: emptyBoard(5),
      tray: [null, null, null],
      size: 5,
      rng: makeRng(seed),
      found: [],
      manifest: [manifestItem],
      manifestFound: [],
      manifestPartnerBias: bias,
    };
  }

  it("partnerBias=0 matches a non-manifest dealer apart from the goal slot (T-0393)", () => {
    // With bias 0 the weighting is identical; the only difference is the
    // daily goal slot, which swaps at most one tile for a manifest
    // ingredient, and only when the plain tray had none.
    const goal = new Set(partners);
    const sampleSize = 100;
    for (let i = 0; i < sampleSize; i++) {
      const biasZero = dealTray(viewWith(0, 1000 + i));
      const noManifest = dealTray({
        bundle: everything,
        board: emptyBoard(5),
        tray: [null, null, null],
        size: 5,
        rng: makeRng(1000 + i),
        found: [],
      });
      if (noManifest.some((t) => t != null && goal.has(t))) {
        expect(biasZero).toEqual(noManifest);
      } else {
        const diff = biasZero.filter((t, k) => t !== noManifest[k]);
        expect(diff).toHaveLength(1);
        expect(goal.has(diff[0]!)).toBe(true);
      }
    }
  });

  it("partnerBias>0 surfaces unfound-manifest partners more often than bias=0", () => {
    // Count how often any manifest partner shows up in the tray with
    // bias=0 vs. bias=1 (very strong). Expect the biased sample to be
    // strictly higher — a 2× multiplier should materially shift the
    // distribution even against a dealer that's already reachability-
    // aware. 80 samples is plenty of statistical power with bias=1 while
    // keeping the test under ~15s.
    const sampleSize = 80;
    const partnerSet = new Set(partners);
    let baseHits = 0;
    let biasedHits = 0;
    for (let i = 0; i < sampleSize; i++) {
      const base = dealTray(viewWith(0, 20000 + i));
      const biased = dealTray(viewWith(1, 20000 + i));
      for (const t of base) if (t && partnerSet.has(t)) baseHits++;
      for (const t of biased) if (t && partnerSet.has(t)) biasedHits++;
    }
    expect(biasedHits).toBeGreaterThan(baseHits);
  });

  it("items on the manifest that are already found drop out of the bias set", () => {
    // With the manifest item already found, the bias set is empty and the
    // goal slot has no target, so the dealer behaves as if there were no
    // manifest.
    const sampleSize = 50;
    for (let i = 0; i < sampleSize; i++) {
      const biased: DealerView = {
        bundle: everything,
        board: emptyBoard(5),
        tray: [null, null, null],
        size: 5,
        rng: makeRng(30000 + i),
        found: [],
        manifest: [manifestItem],
        manifestFound: [manifestItem],
        manifestPartnerBias: 1,
      };
      // Everything found: no bias set and no goal slot, so it deals
      // exactly like a dealer with no manifest at all.
      const plain: DealerView = {
        bundle: everything,
        board: emptyBoard(5),
        tray: [null, null, null],
        size: 5,
        rng: makeRng(30000 + i),
        found: [],
      };
      expect(dealTray(biased)).toEqual(dealTray(plain));
    }
  });
});

/** Build a mid-game "found" set: expand through recipes BFS-style until
 *  we have >=N discoveries. Keeps the softPool reachability wide so the
 *  dealer has a diverse candidate set — closer to a real player's mid-game
 *  state than a fresh run. */
function midGameFound(target: number): string[] {
  const found = new Set<string>(everything.base);
  let changed = true;
  while (changed && found.size < target) {
    changed = false;
    for (const r of everything.recipes) {
      if (found.has(r.out)) continue;
      if (r.all.every((x) => found.has(x))) {
        found.add(r.out);
        changed = true;
        if (found.size >= target) break;
      }
    }
  }
  return [...found];
}

describe("kind-diversity cap (T-0317)", () => {
  // Mid-game: two same-kind tiles pre-placed on the board. The dealer
  // should bias toward other kinds. Low-but-nonzero expected because the
  // fallback kicks in when a layer's candidate set is all one kind.
  it("reduces the rate of same-kind thirds when two of a kind are on board", () => {
    const found = midGameFound(60);
    // Count reachable items per kind in this found-state so we can
    // pick a kind that has plenty of same-kind siblings AND competing
    // kinds — otherwise the fallback dominates and nothing is testable.
    const byKind = new Map<string, string[]>();
    for (const id of found) {
      const it = everything.items.get(id);
      if (!it) continue;
      const arr = byKind.get(it.kind) ?? [];
      arr.push(id);
      byKind.set(it.kind, arr);
    }
    const kindsWithMany = [...byKind.entries()]
      .filter(([, ids]) => ids.length >= 3)
      .sort((a, b) => b[1].length - a[1].length);
    if (kindsWithMany.length < 2) {
      throw new Error("mid-game found set doesn't have enough kind diversity");
    }
    const [targetKind, targetIds] = kindsWithMany[0];

    const size = 5;
    const trials = 40;
    let capHits = 0;
    let noCapHits = 0;
    for (let i = 0; i < trials; i++) {
      // With two same-kind tiles on board → cap should fire.
      const boardCap = emptyBoard(size);
      boardCap[0] = targetIds[0];
      boardCap[1] = targetIds[1];
      const vCap: DealerView = {
        bundle: everything,
        board: boardCap,
        tray: [null, null, null],
        size,
        rng: makeRng(40000 + i),
        found,
      };
      const trayCap = dealTray(vCap);
      for (const t of trayCap) {
        if (!t) continue;
        if (everything.items.get(t)?.kind === targetKind) capHits++;
      }
      // Baseline: only one of that kind on board → cap doesn't fire.
      const boardNoCap = emptyBoard(size);
      boardNoCap[0] = targetIds[0];
      const vNoCap: DealerView = {
        bundle: everything,
        board: boardNoCap,
        tray: [null, null, null],
        size,
        rng: makeRng(40000 + i),
        found,
      };
      const trayNoCap = dealTray(vNoCap);
      for (const t of trayNoCap) {
        if (!t) continue;
        if (everything.items.get(t)?.kind === targetKind) noCapHits++;
      }
    }
    // Cap should materially reduce same-kind draws.
    expect(capHits).toBeLessThan(noCapHits);
  });
});

describe("recency penalty (T-0317)", () => {
  // With a recent tray stocked with one kind, the next deal should favour
  // other kinds. We compare "recent tray says kind X" vs "recent tray says
  // kind Y" and check that X shows up in the next tray *less* in the
  // first case than the second.
  it("down-weights kinds seen in recent trays", () => {
    const size = 5;
    const trials = 50;
    const found = midGameFound(60);

    const byKind = new Map<string, string[]>();
    for (const id of found) {
      const it = everything.items.get(id);
      if (!it) continue;
      const arr = byKind.get(it.kind) ?? [];
      arr.push(id);
      byKind.set(it.kind, arr);
    }
    const kinds = [...byKind.entries()]
      .filter(([, ids]) => ids.length >= 3)
      .map(([k]) => k);
    if (kinds.length < 2) throw new Error("need at least 2 kinds for test");
    const kindA = kinds[0];
    const kindB = kinds[1];
    const sampleA = byKind.get(kindA)![0];

    let hitsWhenAIsRecent = 0;
    let hitsWhenBIsRecent = 0;
    for (let i = 0; i < trials; i++) {
      // Case 1: recent tray contains a kindA tile → kindA should drop.
      const vA: DealerView = {
        bundle: everything,
        board: emptyBoard(size),
        tray: [null, null, null],
        size,
        rng: makeRng(50000 + i),
        found,
        recentTrays: [[sampleA]],
      };
      const trayA = dealTray(vA);
      for (const t of trayA) {
        if (!t) continue;
        if (everything.items.get(t)?.kind === kindA) hitsWhenAIsRecent++;
      }
      // Case 2: recent tray contains kindB tile → kindA free to appear.
      const vB: DealerView = {
        bundle: everything,
        board: emptyBoard(size),
        tray: [null, null, null],
        size,
        rng: makeRng(50000 + i),
        found,
        recentTrays: [[byKind.get(kindB)![0]]],
      };
      const trayB = dealTray(vB);
      for (const t of trayB) {
        if (!t) continue;
        if (everything.items.get(t)?.kind === kindA) hitsWhenBIsRecent++;
      }
    }
    expect(hitsWhenAIsRecent).toBeLessThan(hitsWhenBIsRecent);
  });

  it("stays deterministic for a given seed + recentTrays", () => {
    const v1: DealerView = {
      bundle: everything,
      board: emptyBoard(5),
      tray: [null, null, null],
      size: 5,
      rng: makeRng(12345),
      found: [],
      recentTrays: [["hydrogen"]],
    };
    const v2: DealerView = {
      bundle: everything,
      board: emptyBoard(5),
      tray: [null, null, null],
      size: 5,
      rng: makeRng(12345),
      found: [],
      recentTrays: [["hydrogen"]],
    };
    expect(dealTray(v1)).toEqual(dealTray(v2));
  });
});

describe("terminal tiles are never dealt", () => {
  // Sun has recipe hydrogen+helium→sun but is consumed by nothing, so it
  // sits dead on the board/tray until crumble. Terminals must be
  // craftable but never dealt raw. Sweep a large seed range on empty +
  // partially-populated boards and confirm no terminal ever appears.
  it("neither pickOne nor dealTray ever surfaces a terminal", () => {
    expect(everything.terminal.size).toBeGreaterThan(0);
    const probes = 400;
    for (let seed = 1; seed <= probes; seed++) {
      // Fresh run, no discoveries.
      const tray = dealTray({
        bundle: everything,
        board: emptyBoard(5),
        tray: [null, null, null],
        size: 5,
        rng: makeRng(seed),
        found: [],
      });
      for (const t of tray) {
        expect(t == null || !everything.terminal.has(t)).toBe(true);
      }
      // After the player has "discovered" every terminal — they still
      // must not be dealt (prior behaviour leaked them in via `known`).
      const tray2 = dealTray({
        bundle: everything,
        board: emptyBoard(5),
        tray: [null, null, null],
        size: 5,
        rng: makeRng(1_000_000 + seed),
        found: [...everything.terminal],
      });
      for (const t of tray2) {
        expect(t == null || !everything.terminal.has(t)).toBe(true);
      }
    }
  });
});

describe("make-count penalty (T-0361)", () => {
  // Pick a 2-input base-only recipe so we can prime `found` cheaply and
  // know exactly which ingredients the dealer should consider.
  const twoBase = everything.recipes.find(
    (r) => r.all.length === 2 && r.all.every((x) => everything.base.includes(x)),
  );
  if (!twoBase) throw new Error("no 2-input base-only recipe found");
  const outputItem = twoBase.out;
  const baseIng = twoBase.all[0];

  it("down-weights an over-made output in pickOne", () => {
    // Prime found with the output so it's in the soft pool as a mid-tile.
    // Then compare pickOne frequency for the output with 0 vs 20 makes.
    const freq = (madeN: number): number => {
      let hits = 0;
      const trials = 400;
      for (let i = 0; i < trials; i++) {
        const v: DealerView = {
          bundle: everything,
          board: emptyBoard(5),
          tray: [null, null, null],
          size: 5,
          rng: makeRng(20000 + i),
          found: [outputItem],
          madeCounts: madeN > 0 ? { [outputItem]: madeN } : undefined,
        };
        for (let k = 0; k < 20; k++) {
          const picked = pickOne(v);
          if (picked === outputItem) {
            hits++;
            break;
          }
        }
      }
      return hits / trials;
    };
    const baseline = freq(0);
    const penalized = freq(20);
    // Penalty at n=20 is 1/(1+0.15*20) = 0.25 — a large drop. Even with
    // the recent-makes filter and layered picker in play, penalized
    // frequency should be visibly below baseline.
    expect(penalized).toBeLessThan(baseline * 0.9);
  });

  it("does NOT penalize base ingredients regardless of madeCount", () => {
    // Base ingredients have no incoming recipe, so `bundle.outputs.has(x)`
    // is false and the penalty branch skips them. A base ingredient with
    // a nonsense-high count should pick at roughly the baseline rate.
    expect(everything.outputs.has(baseIng)).toBe(false);
    const freq = (madeN: number): number => {
      let hits = 0;
      const trials = 400;
      for (let i = 0; i < trials; i++) {
        const v: DealerView = {
          bundle: everything,
          board: emptyBoard(5),
          tray: [null, null, null],
          size: 5,
          rng: makeRng(30000 + i),
          found: [],
          madeCounts: madeN > 0 ? { [baseIng]: madeN } : undefined,
        };
        for (let k = 0; k < 20; k++) {
          const picked = pickOne(v);
          if (picked === baseIng) {
            hits++;
            break;
          }
        }
      }
      return hits / trials;
    };
    const baseline = freq(0);
    const withPenaltyAttempt = freq(100);
    // Within 20% of baseline — exemption means the penalty is skipped;
    // any drift is pure RNG noise across 400 trials.
    expect(withPenaltyAttempt).toBeGreaterThan(baseline * 0.8);
    expect(withPenaltyAttempt).toBeLessThan(baseline * 1.2);
  });
});

describe("recent-makes ingredient filter (T-0361)", () => {
  // When an output appears in `recentMakes`, the dealer should block its
  // non-base ingredients from this tray's pools. Find a recipe whose
  // ingredients include at least one non-base output.
  const withOutputIng = everything.recipes.find(
    (r) =>
      r.all.length === 2 &&
      r.all.some((x) => everything.outputs.has(x) && !everything.tools.has(x)),
  );
  if (!withOutputIng) throw new Error("no 2-input recipe with an output ingredient");
  const blockedIng = withOutputIng.all.find(
    (x) => everything.outputs.has(x) && !everything.tools.has(x),
  )!;

  it("drops recent-make ingredients from pickOne results when alternatives exist", () => {
    let blockedHits = 0;
    let freeHits = 0;
    const trials = 300;
    for (let i = 0; i < trials; i++) {
      // Prime found so blockedIng is reachable.
      const found = [...withOutputIng.all, withOutputIng.out];
      const blockedView: DealerView = {
        bundle: everything,
        board: emptyBoard(5),
        tray: [null, null, null],
        size: 5,
        rng: makeRng(40000 + i),
        found,
        recentMakes: [withOutputIng.out],
      };
      const freeView: DealerView = {
        bundle: everything,
        board: emptyBoard(5),
        tray: [null, null, null],
        size: 5,
        rng: makeRng(40000 + i),
        found,
        // no recentMakes → filter is a no-op
      };
      for (let k = 0; k < 10; k++) {
        if (pickOne(blockedView) === blockedIng) {
          blockedHits++;
          break;
        }
      }
      for (let k = 0; k < 10; k++) {
        if (pickOne(freeView) === blockedIng) {
          freeHits++;
          break;
        }
      }
    }
    // The block isn't absolute (filter falls back if it empties the pool),
    // but blocked frequency should be clearly lower than free frequency.
    expect(blockedHits).toBeLessThan(freeHits);
  });

  it("is deterministic given same seed + same recentMakes", () => {
    const makeView = (): DealerView => ({
      bundle: everything,
      board: emptyBoard(5),
      tray: [null, null, null],
      size: 5,
      rng: makeRng(777),
      found: [...withOutputIng.all, withOutputIng.out],
      recentMakes: [withOutputIng.out],
    });
    expect(dealTray(makeView())).toEqual(dealTray(makeView()));
  });
});

describe("novelty dealer (T-0457)", () => {
  // A two-part recipe made from raw ingredients. Mark every other output
  // as already made, so this recipe's output is the only new thing left.
  const base = new Set(everything.base);
  const target = everything.recipes.find(
    (r) => r.all.length === 2 && r.all.every((x) => base.has(x)) && !everything.tools.has(r.all[0]) && !everything.tools.has(r.all[1]),
  )!;
  const lifetimeKnown = [...everything.outputs].filter((id) => id !== target.out);

  function noveltyView(seed: number, since: number): DealerView {
    const board = emptyBoard(6);
    board[14] = target.all[0];
    return {
      ...freshView(6, seed),
      board,
      lifetimeKnown,
      novelty: { since },
    };
  }

  it("has a target recipe to test with", () => {
    expect(target).toBeTruthy();
  });

  it("puts the missing part in the tray once the clock runs out", () => {
    for (let seed = 1; seed <= 25; seed++) {
      const v = noveltyView(seed, 2);
      dealTray(v);
      expect(v.tray).toContain(target.all[1]);
      expect(v.novelty!.since).toBe(0);
    }
  });

  it("only counts the clock up while it still has time", () => {
    let forced = 0;
    for (let seed = 1; seed <= 25; seed++) {
      const v = noveltyView(seed, 0);
      dealTray(v);
      const offered = v.tray.includes(target.all[1]);
      expect(v.novelty!.since).toBe(offered ? 0 : 1);
      if (!offered) forced++;
    }
    // Sanity: the clock isn't trivially satisfied every time.
    expect(forced).toBeGreaterThan(0);
  });

  it("leaves the dealer alone when novelty is off", () => {
    const a = noveltyView(7, 2);
    const b = noveltyView(7, 2);
    a.novelty = null;
    b.novelty = null;
    dealTray(a);
    dealTray(b);
    expect(a.tray).toEqual(b.tray);
  });

  it("feeds a bigger recipe one part per tray once nothing smaller is left", () => {
    // Every output known except one 3+ part recipe made of raw parts.
    // Parts may be made items (they count as known); every recipe for
    // the output needs 3+ parts, so nothing is within two tiles.
    const big = everything.recipes.find(
      (r) =>
        r.all.length >= 3 &&
        !r.all.includes(r.out) &&
        r.all.every((x) => !everything.tools.has(x)) &&
        everything.recipes.filter((q) => q.out === r.out).every((q) => q.all.length >= 3),
    )!;
    expect(big).toBeTruthy();
    const known = [...everything.outputs].filter((id) => id !== big.out);
    for (let seed = 1; seed <= 10; seed++) {
      const v: DealerView = { ...freshView(6, seed), lifetimeKnown: known, novelty: { since: 2 } };
      dealTray(v);
      expect(v.novelty!.focus).toBe(recipeKey(big));
      expect(v.tray.some((x) => x != null && big.all.includes(x))).toBe(true);
      // Next tray, with one part now on the board: still feeds a missing part.
      const placed = v.tray.find((x) => x != null && big.all.includes(x))!;
      const board = emptyBoard(6);
      board[14] = placed;
      const next: DealerView = { ...freshView(6, seed + 100), board, lifetimeKnown: known, novelty: { since: 0, focus: v.novelty!.focus } };
      dealTray(next);
      expect(next.tray.some((x) => x != null && big.all.includes(x) && x !== placed)).toBe(true);
    }
  });
});

describe("mission paths through the collection (T-0839)", () => {
  it("feeds a path step even when its output was collected before", () => {
    const base = new Set(everything.base);
    const step = everything.recipes.find((r) => r.all.length === 2 && r.all.every((x) => base.has(x) && !everything.tools.has(x)))!;
    const lifetimeKnown = [...everything.outputs];
    let fed = 0;
    for (let seed = 1; seed <= 25; seed++) {
      const board = emptyBoard(6);
      board[14] = step.all[0];
      const v: DealerView = { ...freshView(6, seed), board, lifetimeKnown, novelty: { since: 0 }, missionTargets: [step.out] };
      dealTray(v);
      if (v.tray.includes(step.all[1])) fed++;
    }
    expect(fed).toBe(25);
  });
});
