import { describe, expect, it } from "vitest";
import { groupHistoryByLetter, groupHistoryByLevel } from "./history-groups";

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
