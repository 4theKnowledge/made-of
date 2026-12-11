import { describe, expect, it } from "vitest";
import { knownNewestFirst, missionExamples, missionNote } from "./mission-examples";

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

  it("a ship mission shows known finished things; other missions none", () => {
    const known = ["star", "bread"];
    expect(missionExamples({ kind: "ship", target: null }, known, kindOf, finished)).toEqual(["bread"]);
    expect(missionExamples({ kind: "make", target: "bread" }, known, kindOf, finished)).toEqual([]);
    expect(missionExamples({ kind: "fresh", target: null }, known, kindOf, finished)).toEqual([]);
  });

  it("notes say what counts, in the web's words", () => {
    expect(missionNote({ kind: "kind", target: "cosmic" })).toBe("Any cosmic counts, even one you've made before.");
    expect(missionNote({ kind: "fresh", target: null })).toBe("Anything you haven't made yet this run counts.");
    expect(missionNote({ kind: "make", target: "bread" })).toBeNull();
  });
});
