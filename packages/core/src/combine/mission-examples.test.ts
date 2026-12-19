import { describe, expect, it } from "vitest";
import { focusName, knownNewestFirst, missionExamples, missionNote, missionTitle } from "./mission-examples";

const kinds: Record<string, string> = { sun: "cosmic", star: "cosmic", moon: "cosmic", bread: "food", rock: "mineral" };
const kindOf = (id: string) => kinds[id];
const finished = (id: string) => id === "bread";

describe("mission examples (T-0594)", () => {
  it("lists this run's finds newest first, then the collection, once each, bundle items only", () => {
    const known = knownNewestFirst(["rock", "sun", "star"], ["moon", "sun", "comet"], (id) => id in kinds);
    expect(known).toEqual(["star", "sun", "rock", "moon"]);
  });

  it("a kind mission shows known items of that kind; nothing unknown", () => {
    const known = ["star", "rock", "bread"];
    expect(missionExamples({ kind: "kind", target: "cosmic" }, known, kindOf, finished)).toEqual(["star"]);
  });

  it("a sub-kind mission shows known items of that sub-kind and reads its noun (T-0802)", () => {
    const of = (id: string) => (id === "cola" ? ["food", "drink"] : id === "bread" ? ["food", "baking"] : [kinds[id]]);
    expect(missionExamples({ kind: "kind", target: "drink" }, ["bread", "cola"], of, finished)).toEqual(["cola"]);
    expect(missionExamples({ kind: "kind", target: "food" }, ["bread", "cola", "rock"], of, finished)).toEqual(["bread", "cola"]);
    expect(missionTitle({ kind: "kind", target: "drink", need: 3 }, () => undefined)).toBe("Make 3 drinks");
    expect(missionTitle({ kind: "kind", target: "electronic-part", need: 1 }, () => undefined)).toBe("Make an electronic part");
  });

  it("a ship mission shows known finished things; other missions none", () => {
    const known = ["star", "bread"];
    expect(missionExamples({ kind: "ship", target: null }, known, kindOf, finished)).toEqual(["bread"]);
    expect(missionExamples({ kind: "make", target: "bread" }, known, kindOf, finished)).toEqual([]);
    expect(missionExamples({ kind: "fresh", target: null }, known, kindOf, finished)).toEqual([]);
  });

  it("notes say what counts, in the web's words", () => {
    expect(missionNote({ kind: "kind", target: "cosmic" })).toBe("Any cosmic thing counts, even one you've made before.");
    expect(missionNote({ kind: "fresh", target: null })).toBe("Anything you haven't made yet this game counts, even if you've made it in another game.");
    expect(missionNote({ kind: "make", target: "bread" })).toBeNull();
  });
});

describe("mission titles (T-0679)", () => {
  const name = (id: string) => ({ salt: "salt" })[id];
  const t = (kind: string, target: string | null, need: number) => missionTitle({ kind, target, need }, name);

  it("names a make target", () => {
    expect(t("make", "salt", 1)).toBe("Make salt");
    expect(t("make", "nope", 1)).toBe("Make something");
  });

  it("puts kinds in the plural, and a/an for one", () => {
    expect(t("kind", "living", 2)).toBe("Make 2 living things");
    expect(t("kind", "element", 2)).toBe("Make 2 elements");
    expect(t("kind", "element", 1)).toBe("Make an element");
    expect(t("kind", "energy", 2)).toBe("Make 2 kinds of energy");
    expect(t("kind", "information", 3)).toBe("Make 3 pieces of information");
    expect(t("kind", "food", 2)).toBe("Make 2 foods");
    expect(t("kind", "cosmic", 1)).toBe("Make a cosmic thing");
  });

  it("falls back to <kind> things for a kind with no noun yet", () => {
    expect(t("kind", "gadget", 2)).toBe("Make 2 gadget things");
  });

  it("says finished things, chains and discoveries plainly", () => {
    expect(t("ship", null, 2)).toBe("Make 2 finished things");
    expect(t("ship", null, 1)).toBe("Make a finished thing");
    expect(t("chain", null, 1)).toBe("Make a chain");
    expect(t("fresh", null, 3)).toBe("Discover 3 things");
    expect(t("fresh", null, 1)).toBe("Discover something");
  });

  it("covers every kind in the taxonomy", () => {
    for (const k of ["cosmic", "element", "mineral", "living", "substance", "food", "energy", "part", "object", "tool", "place", "information"]) {
      expect(t("kind", k, 2)).not.toMatch(/ thing things$/);
    }
  });
});

describe("focusName (T-0839)", () => {
  it("names a level focus by its kind's plural, capitalised", () => {
    expect(focusName("dish")).toBe("Dishes");
    expect(focusName("kitchen-home")).toBe("Kitchen or home tools");
    expect(focusName("electronic-part")).toBe("Electronic parts");
    expect(focusName("place")).toBe("Places");
  });
  it("falls back to the top-level label for a code with no noun", () => {
    expect(focusName("zzz-unknown")).toBe("Zzz-unknown things");
  });
});
