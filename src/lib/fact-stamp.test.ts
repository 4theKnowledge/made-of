import { describe, expect, it } from "vitest";
import { factRecipeKey, type FactLink } from "./fact-stamp";

const f = (recipeId: string | null, type: string, targetItemId: string, isCanary = false): FactLink => ({ recipeId, type, targetItemId, isCanary });

describe("factRecipeKey (T-0788)", () => {
  const base = [f("r1", "f", "flour"), f("r1", "f", "water"), f("r1", "w", "oven"), f("r2", "f", "flour"), f(null, "s", "field")];

  it("ignores the order of parts and of recipes, and recipe ids", () => {
    const shuffled = [f("x2", "f", "flour"), f(null, "s", "field"), f("x1", "w", "oven"), f("x1", "f", "water"), f("x1", "f", "flour")];
    expect(factRecipeKey(shuffled)).toBe(factRecipeKey(base));
  });

  it("changes when a part, a link type, a recipe or an item-level link changes", () => {
    const k = factRecipeKey(base);
    expect(factRecipeKey(base.map((l) => (l.targetItemId === "water" ? { ...l, targetItemId: "milk" } : l)))).not.toBe(k);
    expect(factRecipeKey(base.map((l) => (l.targetItemId === "oven" ? { ...l, type: "f" } : l)))).not.toBe(k);
    expect(factRecipeKey(base.filter((l) => l.recipeId !== "r2"))).not.toBe(k);
    expect(factRecipeKey(base.filter((l) => l.recipeId !== null))).not.toBe(k);
  });

  it("leaves canary links out", () => {
    expect(factRecipeKey([...base, f("r1", "f", "decoy", true)])).toBe(factRecipeKey(base));
  });
});
