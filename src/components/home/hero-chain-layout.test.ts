import { describe, expect, it } from "vitest";
import { flatten, type ChainStage, type TreeItem } from "./hero-chain-layout";

const item = (slug: string): TreeItem => ({
  slug,
  name: slug.replace(/-/g, " "),
  tier: "F",
  kind: "element",
  symbol: null,
  pictogram: null,
} as TreeItem);

const stage = (id: string, inputs: string[], outputs: string[]): ChainStage => ({
  id,
  era: id,
  inputs: inputs.map(item),
  outputs: outputs.map(item),
});

const slugs = (col: { items: { item: TreeItem }[] }) => col.items.map((it) => it.item.slug);

describe("hero chain flatten", () => {
  const stages = [
    stage("first-atoms", ["big-bang"], ["hydrogen", "helium", "lithium"]),
    stage("first-stars", ["hydrogen", "helium"], ["star"]),
    stage("stardust", ["silicon", "oxygen", "iron"], ["rock"]),
    stage("earth", ["rock", "quartz", "water"], ["sand"]),
  ];
  const flat = flatten(stages);

  it("starts at the big bang and fans out into the first atoms", () => {
    expect(flat.columns.map(slugs)).toEqual([
      ["big-bang"],
      ["hydrogen", "helium", "lithium"],
      ["star"],
      ["silicon", "oxygen", "iron"],
      ["rock", "quartz", "water"],
      ["sand"],
    ]);
    expect(flat.edges.filter((e) => e.fromCol === 0)).toEqual([
      { fromCol: 0, fromSlot: 0, toCol: 1, toSlot: 0 },
      { fromCol: 0, fromSlot: 0, toCol: 1, toSlot: 1 },
      { fromCol: 0, fromSlot: 0, toCol: 1, toSlot: 2 },
    ]);
    expect(flat.columns[1].isFinal).toBe(true);
    expect(flat.columns[1].items.every((it) => it.isFinal)).toBe(true);
  });

  it("converges hydrogen and helium on a star; lithium gets no beam and fades", () => {
    expect(flat.edges.filter((e) => e.fromCol === 1)).toEqual([
      { fromCol: 1, fromSlot: 0, toCol: 2, toSlot: 0 },
      { fromCol: 1, fromSlot: 1, toCol: 2, toSlot: 0 },
    ]);
    const [h, he, li] = flat.columns[1].items;
    expect(h.fadeAt).toBeUndefined();
    expect(he.fadeAt).toBeUndefined();
    expect(li.fadeAt).toBe(2);
  });

  it("puts each era on its stage's output column, a fan-out's on its source", () => {
    expect(flat.eras).toEqual({ 0: "first-atoms", 2: "first-stars", 4: "stardust", 5: "earth" });
  });

  it("still carries a single output into the next stage's inputs", () => {
    expect(flat.columns[4].items.map((it) => it.isFinal)).toEqual([true, false, false]);
    expect(flat.edges.filter((e) => e.fromCol === 4)).toHaveLength(3);
    expect(flat.edges.filter((e) => e.fromCol === 2)).toHaveLength(3);
  });

  it("marks only the last stage's output as the finale", () => {
    expect(flat.columns.map((c) => c.isFinale)).toEqual([false, false, false, false, false, true]);
  });
});
