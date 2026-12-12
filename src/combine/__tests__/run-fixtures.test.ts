/**
 * Recorded-run fixtures (T-0499, runbook Phase 1c).
 *
 * Replays every recorded run in fixtures/runs through the engine and
 * checks it lands exactly where it did when it was recorded. A failure
 * here means the reducer's output changed:
 *
 *   - If you meant to change scoring, the dealer, recipes or state
 *     transitions: bump ENGINE_VERSION and run `npm run fixtures:record`
 *     in the same commit.
 *   - If you didn't: the change leaked into the engine. Fix that instead.
 *
 * The native app will run these same fixtures, to prove every client
 * replays runs the same way the server does.
 */

import { describe, expect, it } from "vitest";
import { ENGINE_VERSION, newGame, reduce, upgradeState, type Event, type GameState } from "../engine";
import { replayActions } from "../server-engine";
import { hydrateBundle, serialiseBundle } from "../serialise";
import { eventsHash, stateHash, summarise } from "./run-fixtures/fingerprint";
import { loadBundle, loadFixtures, type RunFixture } from "./run-fixtures/format";

const fixtures = loadFixtures();
const bundles = new Map<string, ReturnType<typeof loadBundle>>();
const bundleOf = (f: RunFixture) => {
  let b = bundles.get(f.bundle);
  if (!b) {
    b = loadBundle(f.bundle);
    bundles.set(f.bundle, b);
  }
  return b;
};

function start(f: RunFixture) {
  return newGame(f.start.theme, bundleOf(f), f.start);
}

/** Store-and-load the way checkpoints and saves do: plain JSON. */
function roundTrip(state: GameState): GameState {
  return upgradeState(JSON.parse(JSON.stringify(state)) as GameState);
}

describe("recorded run fixtures", () => {
  it("has the expected set of fixtures", () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(20);
    const modes = new Set(fixtures.map((f) => f.start.mode));
    expect([...modes].sort()).toEqual(["daily", "endless", "fast"]);
  });

  it("were recorded at the current ENGINE_VERSION", () => {
    const stale = fixtures.filter((f) => f.engineVersion !== ENGINE_VERSION).map((f) => f.name);
    expect(stale, "fixtures recorded on an older engine: run `npm run fixtures:record`").toEqual([]);
  });

  describe.each(fixtures.map((f) => [f.name, f] as const))("%s", (_name, f) => {
    it("replays to the recorded result", () => {
      const first = start(f);
      expect(stateHash(first.state), "initial state").toBe(f.expect.initialStateHash);
      let state = first.state;
      const events: Event[] = [...first.events];
      for (const action of f.actions) {
        const res = reduce(state, bundleOf(f), action);
        state = res.state;
        events.push(...res.events);
      }
      // Summary first: when it drifts, the diff says what changed.
      expect(summarise(state, events)).toEqual(f.expect.summary);
      expect(stateHash(state), "final state").toBe(f.expect.finalStateHash);
      expect(eventsHash(events), "events").toBe(f.expect.eventsHash);
    });

    it("replays the same through the server's replayActions", () => {
      const res = replayActions(start(f).state, bundleOf(f), f.actions);
      expect(stateHash(res.state)).toBe(f.expect.finalStateHash);
    });

    it("survives a save and resume half way", () => {
      const half = Math.floor(f.actions.length / 2);
      const first = replayActions(start(f).state, bundleOf(f), f.actions.slice(0, half));
      const rest = replayActions(roundTrip(first.state), bundleOf(f), f.actions.slice(half));
      expect(stateHash(rest.state)).toBe(f.expect.finalStateHash);
    });

    // T-0645: the app gets the bundle as JSON and the run's state from
    // /local, plays on the device and sends batches; the server replays
    // them on its own bundle. Both have to land on the same state.
    it("replays the same on a bundle sent over the wire and a state loaded half way", () => {
      const wire = hydrateBundle(JSON.parse(JSON.stringify(serialiseBundle(bundleOf(f)))));
      const half = Math.floor(f.actions.length / 2);
      const first = replayActions(start(f).state, bundleOf(f), f.actions.slice(0, half));
      let state = roundTrip(first.state);
      for (const action of f.actions.slice(half)) state = reduce(state, wire, action).state;
      expect(stateHash(state)).toBe(f.expect.finalStateHash);
    });
  });
});
