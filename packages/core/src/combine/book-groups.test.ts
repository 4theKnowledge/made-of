import { describe, expect, it } from "vitest";
import { groupBySubkind, kindName } from "./book-groups";

describe("groupBySubkind (T-0813)", () => {
  const items = {
    kite: { subkind: "toy", subkindLabel: "Toy" },
    bus: { subkind: "vehicle", subkindLabel: "Vehicle" },
    ball: { subkind: "toy", subkindLabel: "Toy" },
    hat: { subkind: "clothing", subkindLabel: "Clothing" },
    thing: {},
  };

  it("splits by sub-kind in label order, keeping each section's order, the rest last", () => {
    expect(groupBySubkind(["kite", "thing", "bus", "ball", "hat"], items)).toEqual([
      { subkind: "clothing", label: "Clothing", ids: ["hat"] },
      { subkind: "toy", label: "Toy", ids: ["kite", "ball"] },
      { subkind: "vehicle", label: "Vehicle", ids: ["bus"] },
      { subkind: null, label: null, ids: ["thing"] },
    ]);
  });

  it("gives one unlabelled section when nothing has a sub-kind", () => {
    expect(groupBySubkind(["a", "b"], { a: {}, b: { subkind: null } })).toEqual([{ subkind: null, label: null, ids: ["a", "b"] }]);
  });

  it("falls back to the code when a label is missing, and skips nothing", () => {
    expect(groupBySubkind(["x", "y"], { x: { subkind: "gem" } })).toEqual([
      { subkind: "gem", label: "gem", ids: ["x"] },
      { subkind: null, label: null, ids: ["y"] },
    ]);
  });

  it("names an item by its sub-kind, else its kind", () => {
    expect(kindName({ kind: "object", subkindLabel: "Toy" })).toBe("Toy");
    expect(kindName({ kind: "object" })).toBe("Object");
    expect(kindName({ kind: "energy", subkindLabel: null })).toBe("Energy");
  });
});
