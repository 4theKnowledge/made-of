import { describe, expect, it } from "vitest";
import { dropOversizedIngredients, isEndgameSize, MAX_INGREDIENT_PARTS } from "./recipe-size";

type R = { out: string; parts: string[] };
const parts = (k: number, prefix = "p") => Array.from({ length: k }, (_, i) => `${prefix}${i}`);
const split = (rs: R[]) => dropOversizedIngredients(rs, (r) => r.out, (r) => r.parts);

describe("isEndgameSize", () => {
  it("is false up to MAX_INGREDIENT_PARTS and true above", () => {
    expect(isEndgameSize(MAX_INGREDIENT_PARTS)).toBe(false);
    expect(isEndgameSize(MAX_INGREDIENT_PARTS + 1)).toBe(true);
  });
});

describe("dropOversizedIngredients", () => {
  it("keeps an endgame-sized recipe for an end product", () => {
    const car: R = { out: "car", parts: parts(8) };
    expect(split([car])).toEqual({ kept: [car], dropped: [] });
  });

  it("drops an endgame-sized recipe whose output another recipe uses", () => {
    const wafer: R = { out: "wafer", parts: parts(9) };
    const die: R = { out: "die", parts: ["wafer", "saw"] };
    const { kept, dropped } = split([wafer, die]);
    expect(kept).toEqual([die]);
    expect(dropped).toEqual([wafer]);
  });

  it("never drops recipes of 7 parts or fewer, whatever their role", () => {
    const seven: R = { out: "x", parts: parts(7) };
    const user: R = { out: "y", parts: ["x", "z"] };
    expect(split([seven, user]).dropped).toEqual([]);
  });

  it("counts a dropped recipe's parts as ingredients, so the result doesn't depend on order", () => {
    // big uses mid; mid is endgame-sized and an ingredient, so it drops; big
    // is an end product and stays. Same in either order.
    const mid: R = { out: "mid", parts: parts(8, "m") };
    const big: R = { out: "big", parts: ["mid", ...parts(8, "b")] };
    expect(split([mid, big]).kept).toEqual([big]);
    expect(split([big, mid]).kept).toEqual([big]);
  });
});
