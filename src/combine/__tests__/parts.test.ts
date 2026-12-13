import { describe, it, expect } from "vitest";
import { loadKnowledgeBase } from "../../data/load";
import { toRows } from "../../data/rows";
import { buildSnapshot } from "../../graph/snapshot";
import { buildThemeBundle } from "../data";
import { newGame } from "../engine";
import {
  BOARD_CELLS,
  collectRecipeParts,
  isCombinableLinkType,
  isEndgameSize,
  isPlayableRecipe,
  MAX_INGREDIENT_PARTS,
} from "../parts";

describe("isCombinableLinkType", () => {
  it("accepts f, w, n, e", () => {
    for (const t of ["f", "w", "n", "e"]) expect(isCombinableLinkType(t)).toBe(true);
  });
  it("rejects s and unknowns", () => {
    expect(isCombinableLinkType("s")).toBe(false);
    expect(isCombinableLinkType("x")).toBe(false);
    expect(isCombinableLinkType("")).toBe(false);
  });
});

describe("collectRecipeParts", () => {
  it("includes all four recipe-scoped link types", () => {
    const { all, hadSelfRef } = collectRecipeParts(
      [
        { type: "f", targetId: "a" },
        { type: "w", targetId: "b" },
        { type: "n", targetId: "c" },
        { type: "e", targetId: "d" },
      ],
      "out",
    );
    expect(hadSelfRef).toBe(false);
    expect(all.sort()).toEqual(["a", "b", "c", "d"]);
  });

  it("drops the item's self-reference and flags hadSelfRef", () => {
    const { all, hadSelfRef } = collectRecipeParts(
      [
        { type: "f", targetId: "paper" },
        { type: "f", targetId: "water" },
      ],
      "paper",
    );
    expect(hadSelfRef).toBe(true);
    expect(all).toEqual(["water"]);
  });

  it("ignores non-combinable types like s (comes-from)", () => {
    const { all } = collectRecipeParts(
      [
        { type: "s", targetId: "lab" },
        { type: "f", targetId: "a" },
      ],
      "out",
    );
    expect(all).toEqual(["a"]);
  });

  it("dedups repeated parts", () => {
    const { all } = collectRecipeParts(
      [
        { type: "f", targetId: "a" },
        { type: "w", targetId: "a" },
      ],
      "out",
    );
    expect(all).toEqual(["a"]);
  });
});

describe("isPlayableRecipe", () => {
  it("keeps 1-input recipes (promote action)", () => {
    expect(isPlayableRecipe({ all: ["a"], hadSelfRef: false })).toBe(true);
  });
  it("keeps 2–7 part recipes", () => {
    for (let n = 2; n <= 7; n++) {
      const parts = Array.from({ length: n }, (_, i) => `p${i}`);
      expect(isPlayableRecipe({ all: parts, hadSelfRef: false })).toBe(true);
    }
  });
  it("keeps endgame sizes up to the board's cells; the role check comes later (T-0736)", () => {
    const n = (k: number) => Array.from({ length: k }, (_, i) => `p${i}`);
    expect(isPlayableRecipe({ all: n(8), hadSelfRef: false })).toBe(true);
    expect(isPlayableRecipe({ all: n(BOARD_CELLS), hadSelfRef: false })).toBe(true);
  });
  it("rejects 0-part recipes and recipes bigger than the board", () => {
    expect(isPlayableRecipe({ all: [], hadSelfRef: false })).toBe(false);
    const tooBig = Array.from({ length: BOARD_CELLS + 1 }, (_, i) => `p${i}`);
    expect(isPlayableRecipe({ all: tooBig, hadSelfRef: false })).toBe(false);
  });
  it("rejects self-ref collapses to <2 parts", () => {
    expect(isPlayableRecipe({ all: ["water"], hadSelfRef: true })).toBe(false);
  });
  it("keeps self-ref recipes that still have >=2 parts", () => {
    expect(isPlayableRecipe({ all: ["water", "pulp"], hadSelfRef: true })).toBe(true);
  });
});

describe("recipe size in a real theme bundle (T-0736)", () => {
  const bundle = buildThemeBundle(buildSnapshot(toRows(loadKnowledgeBase())), "everything");

  it("BOARD_CELLS matches the board every game uses", () => {
    const { state } = newGame("everything", bundle, { seed: 1 });
    expect(state.board.length).toBe(BOARD_CELLS);
  });

  it("every endgame-sized recipe in the bundle makes an end product", () => {
    for (const r of bundle.recipes) {
      if (!isEndgameSize(r.all.length)) continue;
      expect(bundle.terminal.has(r.out), `${r.out} has ${r.all.length} parts but is an ingredient`).toBe(true);
    }
  });

  it("ingredients keep to MAX_INGREDIENT_PARTS", () => {
    for (const r of bundle.recipes) {
      if (bundle.ingredients.has(r.out)) expect(r.all.length).toBeLessThanOrEqual(MAX_INGREDIENT_PARTS);
    }
  });
});
