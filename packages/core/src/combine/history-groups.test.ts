import { describe, expect, it } from "vitest";
import { groupHistoryByLetter, groupHistoryByLevel, groupHistoryByTurn } from "./history-groups";

const it_ = (id: string, name: string) => ({ id, name });

describe("groupHistoryByLevel (T-0580)", () => {
  it("groups by level, highest first, A–Z within each, unrecorded last as Earlier", () => {
    const items = [it_("a", "salt"), it_("b", "egg"), it_("c", "flour"), it_("d", "milk"), it_("e", "apple")];
    const groups = groupHistoryByLevel(items, { a: 2, b: 1, c: 2, e: 1 });
    expect(groups.map((g) => [g.label, g.items.map((x) => x.name)])).toEqual([
      ["Level 2", ["flour", "salt"]],
      ["Level 1", ["apple", "egg"]],
      ["Earlier", ["milk"]],
    ]);
  });

  it("puts everything under Earlier when no levels are recorded", () => {
    expect(groupHistoryByLevel([it_("a", "b")], undefined)).toEqual([{ label: "Earlier", items: [it_("a", "b")] }]);
  });

  it("returns no groups for no items", () => {
    expect(groupHistoryByLevel([], {})).toEqual([]);
  });
});

describe("groupHistoryByLetter (T-0692)", () => {
  it("groups by first letter, A–Z, with anything else first under #", () => {
    const items = [it_("a", "salt"), it_("b", "egg"), it_("c", "Sand"), it_("d", "1-up"), it_("e", "apple")];
    expect(groupHistoryByLetter(items).map((g) => [g.label, g.items.map((x) => x.name)])).toEqual([
      ["#", ["1-up"]],
      ["A", ["apple"]],
      ["E", ["egg"]],
      ["S", ["salt", "Sand"]],
    ]);
  });
});

describe("groupHistoryByTurn (T-0692)", () => {
  it("groups newest first by age, keeps order inside, starters last", () => {
    const items = ["n", "m", "r", "o", "s", "u"].map((id) => it_(id, id));
    const turns = { n: 20, m: 18, r: 12, o: 3, s: 0 };
    expect(groupHistoryByTurn(items, turns, 20).map((g) => [g.label, g.items.map((x) => x.id)])).toEqual([
      ["Just now", ["n", "m"]],
      ["A few turns ago", ["r"]],
      ["Earlier this game", ["o", "u"]],
      ["At the start", ["s"]],
    ]);
  });

  it("puts everything under Earlier this game when no turns are recorded", () => {
    expect(groupHistoryByTurn([it_("a", "a")], undefined, 5)).toEqual([{ label: "Earlier this game", items: [it_("a", "a")] }]);
  });
});
