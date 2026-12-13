/**
 * Device prediction (T-0647): every move in the recorded runs, predicted
 * the way the app does (the board's kit only, a blind rng) against the
 * server's own reduce on the whole bundle. A prediction either refuses
 * (a random draw: the move waits for the server) or plays out exactly as
 * the server's did; it never shows something the server then undoes.
 */

import { describe, expect, it } from "vitest";
import { newGame, reduce, type GameState } from "../engine";
import { BlindRngError } from "@made-of/core/combine/engine/rng";
import {
  PREDICTABLE_ACTIONS,
  applyPredictDiff,
  kitBundle,
  predictDiff,
  mergeKit,
  predictKit,
  redactState,
  sameVisibleEvents,
  type Kit,
} from "@made-of/core/combine/engine/kit";
import { loadBundle, loadFixtures } from "./run-fixtures/format";
import { canonicalJson } from "@made-of/core/combine/engine/fingerprint";

/** Over the wire and back, as the app receives it. */
const wire = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

const fixtures = loadFixtures().filter((f) => f.start.mode !== "fast");

/** What the board shows after a move, the deal and missions aside. */
const shown = (s: GameState) => ({
  board: s.board,
  hold: s.hold,
  score: s.score,
  made: s.made,
  found: s.found,
  crumb: s.crumb,
  shored: s.shored,
  moves: s.moves,
  manifestFound: s.manifestFound,
  bonusFound: s.bonusFound,
  chapter: s.chapter,
  // A predicted picker has its "?" options in the kit's order, not yet
  // the server's shuffle: the same options, the order aside.
  choosing: s.choosing && {
    ...s.choosing,
    blindOrder: undefined,
    options: [...s.choosing.options].sort((a, b) => a.id.localeCompare(b.id)),
    optionCells: undefined,
    // An ingredients picker's `cells` is its first option's cells, so it
    // follows the order too (each pick uses its own optionCells).
    cells: s.choosing.kind === "ingredients" ? undefined : s.choosing.cells,
  },
});

describe("device prediction over the recorded runs", () => {
  const totals = { moves: 0, predictable: 0, predicted: 0, blind: 0, kitRecipes: 0, bundleRecipes: 0 };

  it.each(fixtures.map((f) => [f.name, f] as const))("%s: a prediction is right or refuses", (_name, f) => {
    const bundle = loadBundle(f.bundle);
    let state: GameState = newGame(f.start.theme, bundle, f.start).state;
    // The app's kit grows as answers arrive, as here: one delta per move.
    let kit: Kit = wire(predictKit(bundle, state));
    // The app's copy of the run, kept from GET's pstate and each answer's pdiff.
    let phone: GameState = wire(redactState(state));
    for (const action of f.actions) {
      totals.moves++;
      const real = reduce(state, bundle, action);
      if (PREDICTABLE_ACTIONS.has(action.type) && !state.over) {
        totals.predictable++;
        try {
          const p = reduce(phone, kitBundle(bundle.theme, kit), action);
          totals.predicted++;
          expect(sameVisibleEvents(p.events, real.events), `${action.type} at move ${state.moves}`).toBe(true);
          if (!real.state.over) {
            const a = shown(p.state) as Record<string, unknown>;
            const b = shown(real.state) as Record<string, unknown>;
            const diff = Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
            expect(diff, `${action.type} at move ${state.moves}: ${diff.map((k) => `${k}: ${JSON.stringify(a[k]).slice(0, 200)} vs ${JSON.stringify(b[k]).slice(0, 200)}`).join(" | ")}`).toEqual([]);
          }
        } catch (e) {
          if (!(e instanceof BlindRngError)) throw e;
          totals.blind++;
        }
      }
      kit = mergeKit(kit, wire(predictKit(bundle, real.state, state)));
      if (real.state !== state) phone = applyPredictDiff(phone, wire(predictDiff(state, real.state)));
      expect(canonicalJson(phone), `the app's copy after ${action.type}`).toBe(canonicalJson(redactState(real.state)));
      totals.kitRecipes += kit.recipes.length;
      totals.bundleRecipes += bundle.recipes.length;
      state = real.state;
    }
  });

  it("most moves are predicted, with a small slice of the theme", () => {
    const share = totals.predicted / totals.predictable;
    const kitShare = totals.kitRecipes / totals.bundleRecipes;
    console.log(
      `predicted ${totals.predicted}/${totals.predictable} predictable moves (${(share * 100).toFixed(1)}%), ` +
        `${totals.blind} waited; kit held ${(kitShare * 100).toFixed(1)}% of the theme's recipes on average`,
    );
    expect(share).toBeGreaterThan(0.8);
  });
});
