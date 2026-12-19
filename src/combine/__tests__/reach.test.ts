import { describe, expect, it } from "vitest";
import { REACH_CAP, reachFrom, runHave } from "@made-of/core/combine/engine/reach";
import { r, tinyBundle } from "./tiny-bundle";

// a+b→x, x+c→y, x+x→z, a+c→w, w+b→y; a chain d1..d5 for the cap.
const bundle = tinyBundle(
  [r("a+b", "x"), r("x+c", "y"), r("x+x", "z"), r("a+c", "w"), r("w+b", "y"), r("a+a", "d1"), r("d1+a", "d2"), r("d2+a", "d3"), r("d3+a", "d4"), r("d4+a", "d5")],
  ["a", "b", "c"],
);
const base = new Set(["a", "b", "c"]);

describe("reach: steps from what the player holds (T-0839)", () => {
  it("measures a target by the makes it takes", () => {
    const reach = reachFrom(bundle, base);
    expect(reach.depth("x")).toBe(1);
    expect(reach.depth("y")).toBe(2);
    // x is made once and used twice.
    expect(reach.depth("z")).toBe(2);
  });

  it("counts a held item as free, but never as a target of depth 0", () => {
    const reach = reachFrom(bundle, new Set([...base, "x"]));
    expect(reach.depth("x")).toBe(1);
    expect(reach.depth("y")).toBe(1);
  });

  it("stops at REACH_CAP", () => {
    const reach = reachFrom(bundle, base);
    expect(reach.depth("d4")).toBe(REACH_CAP);
    expect(reach.depth("d5")).toBe(Infinity);
    expect(reach.depth("nothing-makes-this")).toBe(Infinity);
  });

  it("keeps the path, ending with the target's own recipe", () => {
    const path = reachFrom(bundle, base).path("y");
    expect(path).toHaveLength(2);
    expect(path[path.length - 1].out).toBe("y");
    expect(path[0].all.every((p) => base.has(p))).toBe(true);
  });

  it("counts a shared intermediate once (review focus 3)", () => {
    // q needs x twice over two routes: x+w→q costs x (1) + w (1) + 1 = 3.
    const b = tinyBundle([r("a+b", "x"), r("a+c", "w"), r("x+w", "q"), r("x+x", "z"), r("z+w", "p")], ["a", "b", "c"]);
    const reach = reachFrom(b, base);
    expect(reach.depth("q")).toBe(3);
    // p: z (x once, then z: 2) + w (1) + 1 = 4, not 5.
    expect(reach.depth("p")).toBe(4);
    expect(new Set(reach.path("p").map((rc) => rc.out))).toEqual(new Set(["x", "z", "w", "p"]));
  });

  it("never counts the collection as held, head start or not (T-0839 tuning)", () => {
    // A collection item still has to be dealt before it can be used: counted
    // as held, a head start's one-step targets finished 51% in the sim, against
    // 77% from level 1.
    const state = { found: ["x"], board: ["a", null], hold: [null], lifetimeKnown: ["w"], startLevel: undefined as number | undefined };
    expect([...runHave(state, bundle)].sort()).toEqual(["a", "b", "c", "x"]);
    const headStart: Parameters<typeof runHave>[0] & { startLevel: number } = { ...state, startLevel: 25 };
    expect([...runHave(headStart, bundle)].sort()).toEqual(["a", "b", "c", "x"]);
  });
});
