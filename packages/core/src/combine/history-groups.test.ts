import { describe, expect, it } from "vitest";
import { groupHistoryByLevel } from "./history-groups";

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
