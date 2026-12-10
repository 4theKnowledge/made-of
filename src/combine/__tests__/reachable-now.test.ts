import { describe, expect, it } from "vitest";
import { reachableNow } from "../progression";
import type { ThemeBundle } from "../types";
import type { CombineRecipe } from "@made-of/core/combine/types";

function fakeBundle(recipes: CombineRecipe[], base: string[] = []): ThemeBundle {
  const byIngredient = new Map<string, CombineRecipe[]>();
  for (const r of recipes) {
    for (const x of r.all) {
      let list = byIngredient.get(x);
      if (!list) {
        list = [];
        byIngredient.set(x, list);
      }
      list.push(r);
    }
  }
  return {
    theme: {
      k: "test",
      name: "Test",
      desc: "",
      ages: ["one"],
      collectionVersion: 0,
    },
    recipes,
    byIngredient,
    outputs: new Set(recipes.map((r) => r.out)),
    ingredients: new Set(recipes.flatMap((r) => r.all)),
    base,
    mid: [],
    tools: new Set(),
    terminal: new Set(),
    sameIngredients: new Map(),
    items: new Map(),
    outBand: new Map(recipes.map((r) => [r.out, r.band])),
  };
}

const R = (out: string, all: string[], band = 1): CombineRecipe => ({
  id: `test-${out}-${all.join("+")}`,
  out,
  from: all,
  with: [],
  needs: [],
  evolved: [],
  all,
  lvl: band,
  band,
});

describe("reachableNow", () => {
  it("returns recipes whose ingredients are all on the board", () => {
    const bundle = fakeBundle([R("wood", ["stick", "stick"]), R("fire", ["stick", "stone"])], [
      "stick",
      "stone",
    ]);
    const board = ["stick", "stick", null, null];
    const got = reachableNow(bundle, board, [null, null, null], [null, null]);
    expect(got.map((r) => r.out)).toEqual(["wood"]);
  });

  it("is multiset-aware (needs two stick for wood)", () => {
    const bundle = fakeBundle([R("wood", ["stick", "stick"])], ["stick"]);
    // Only one stick on the board → not reachable
    const only1 = reachableNow(bundle, ["stick"], [null, null, null], [null, null]);
    expect(only1).toHaveLength(0);
    // Two sticks (board + tray) → reachable
    const both = reachableNow(bundle, ["stick"], ["stick", null, null], [null, null]);
    expect(both.map((r) => r.out)).toEqual(["wood"]);
  });

  it("counts tiles across board, tray, and hold", () => {
    const bundle = fakeBundle([R("fire", ["stick", "stone"])], ["stick", "stone"]);
    const got = reachableNow(bundle, ["stick"], [null, null, null], ["stone"]);
    expect(got.map((r) => r.out)).toEqual(["fire"]);
  });

  it("includes recipes whose ingredients are dealt but not yet discovered (T-0401)", () => {
    // 'ember' is neither base nor discovered, but the dealer serves one-hop
    // ingredients like it. Two embers on the board can fire, so show it.
    const bundle = fakeBundle([R("flame", ["ember", "ember"])], ["stick"]);
    const got = reachableNow(bundle, ["ember", "ember"], [null, null, null], [null, null]);
    expect(got.map((r) => r.out)).toEqual(["flame"]);
  });

  it("mixes known and undiscovered tiles, in bundle order", () => {
    const bundle = fakeBundle(
      [R("ash", ["ember", "stick"]), R("wood", ["stick", "stick"]), R("smoke", ["ember", "wet"])],
      ["stick"],
    );
    const got = reachableNow(bundle, ["stick", "ember", null], ["stick", null, null], [null, null]);
    expect(got.map((r) => r.out)).toEqual(["ash", "wood"]);
  });

  it("returns empty when inventory is empty", () => {
    const bundle = fakeBundle([R("wood", ["stick", "stick"])], ["stick"]);
    const got = reachableNow(
      bundle,
      [null, null, null, null],
      [null, null, null],
      [null, null],
    );
    expect(got).toHaveLength(0);
  });

  it("only suggests a 1-input recipe when its ingredient is on the board (promote)", () => {
    const bundle = fakeBundle([R("ultrapure water", ["water"])], ["water"]);
    const inTray = reachableNow(bundle, [null, null], ["water", null, null], [null, null]);
    expect(inTray).toEqual([]);
    const inHold = reachableNow(bundle, [null, null], [null, null, null], ["water", null]);
    expect(inHold).toEqual([]);
    const onBoard = reachableNow(bundle, ["water", null], [null, null, null], [null, null]);
    expect(onBoard.map((r) => r.out)).toEqual(["ultrapure water"]);
  });
});
