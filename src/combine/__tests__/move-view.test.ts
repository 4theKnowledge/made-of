/**
 * Thin-client move view (T-0528 spike): hidden fields stay on the server,
 * and a client applying each move's diff ends up with the same view as
 * one that received the full state every move.
 */

import { describe, expect, it } from "vitest";
import { newGame, reduce } from "../engine";
import { applyDiff, clientView, diffViews, HIDDEN_FIELDS, stableJson } from "@made-of/core/combine/move-view";
import { loadBundle, loadFixtures } from "./run-fixtures/format";

describe("move view", () => {
  const fixture = loadFixtures().find((f) => f.name === "endless-returning-large")!;
  const bundle = loadBundle(fixture.bundle);

  it("leaves the dealer's internals out", () => {
    const { state } = newGame(fixture.start.theme, bundle, fixture.start);
    const view = clientView(state) as unknown as Record<string, unknown>;
    for (const k of HIDDEN_FIELDS) expect(view, k).not.toHaveProperty(k);
    expect(view.board).toEqual(state.board);
    expect(view.canUndo).toBe(false);
  });

  it("rebuilds the full view from diffs across a recorded run", () => {
    let state = newGame(fixture.start.theme, bundle, fixture.start).state;
    let mirrored = clientView(state);
    let sawUndo = false;
    for (const action of fixture.actions) {
      const prev = clientView(state);
      state = reduce(state, bundle, action).state;
      const next = clientView(state);
      sawUndo ||= next.canUndo;
      mirrored = applyDiff(mirrored, diffViews(prev, next));
      expect(mirrored).toEqual(next);
    }
    expect(sawUndo).toBe(true);
  });

  it("ignores key order, as jsonb reorders keys", () => {
    const { state } = newGame(fixture.start.theme, bundle, fixture.start);
    const a = clientView(state);
    const b = { ...a, crumb: [{ n: 2, id: "x" }] } as typeof a;
    const c = { ...a, crumb: [{ id: "x", n: 2 }] } as typeof a;
    expect(stableJson(b)).toBe(stableJson(c));
    expect(diffViews(b, c).set).toEqual({});
  });

  it("reports keys that disappear", () => {
    const { state } = newGame(fixture.start.theme, bundle, fixture.start);
    const a = clientView(state);
    const b = { ...a } as Record<string, unknown>;
    delete b.missions;
    const diff = diffViews(a, b as typeof a);
    expect(diff.unset).toEqual(["missions"]);
    expect(applyDiff(a, diff)).not.toHaveProperty("missions");
  });
});
