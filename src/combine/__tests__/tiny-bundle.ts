/**
 * Hand-built theme bundles for engine tests (T-0839). `r("a+b", "x")` is a
 * recipe a + b → x. Items get kind "object" unless `kinds` says otherwise:
 * `kinds: { x: "food/dish" }` gives x kind food, sub-kind dish.
 */
import type { CombineItem, CombineRecipe } from "@made-of/core/combine/types";
import type { ThemeBundle } from "@made-of/core/combine/engine/bundle";

export function r(parts: string, out: string): CombineRecipe {
  const all = parts.split("+");
  return { id: `${parts}=${out}`, out, from: all, with: [], needs: [], evolved: [], all, lvl: 1, band: 1 };
}

export function tinyBundle(recipes: CombineRecipe[], base: string[], kinds: Record<string, string> = {}): ThemeBundle {
  const byIngredient = new Map<string, CombineRecipe[]>();
  for (const rc of recipes) for (const x of rc.all) byIngredient.set(x, [...(byIngredient.get(x) ?? []), rc]);
  for (const list of byIngredient.values()) list.sort((a, b) => b.all.length - a.all.length);
  const sameIngredients = new Map<string, CombineRecipe[]>();
  for (const rc of recipes) {
    const key = [...rc.all].sort().join("+");
    sameIngredients.set(key, [...(sameIngredients.get(key) ?? []), rc]);
  }
  const ids = new Set([...base, ...recipes.flatMap((rc) => [rc.out, ...rc.all])]);
  const items = new Map<string, CombineItem>();
  for (const id of ids) {
    const [kind, subkind] = (kinds[id] ?? "object").split("/");
    items.set(id, { id, slug: id, name: id, tier: "M", kind, ...(subkind ? { subkind, subkindLabel: subkind } : {}) } as CombineItem);
  }
  const outputs = new Set(recipes.map((rc) => rc.out));
  const ingredients = new Set(recipes.flatMap((rc) => rc.all));
  return {
    theme: { k: "everything", name: "Test", desc: "", ages: ["one"], collectionVersion: 0 },
    recipes,
    byIngredient,
    outputs,
    ingredients,
    base,
    mid: [...ingredients].filter((x) => outputs.has(x)),
    tools: new Set(),
    terminal: new Set([...outputs].filter((x) => !ingredients.has(x))),
    sameIngredients,
    items,
    outBand: new Map(recipes.map((rc) => [rc.out, rc.band])),
  } as ThemeBundle;
}

/**
 * `chains` chains `depth` deep off base a, b and a tool t{i} per chain:
 * c{i}d1 = b + t{i}, c{i}d{k} = c{i}d{k-1} + a. Every chain end is terminal.
 * Kinds: depth 1 "substance/metal", the rest "object/toy".
 */
export function deepBundle(chains: number, depth: number): ThemeBundle {
  const recipes: CombineRecipe[] = [];
  const kinds: Record<string, string> = {};
  const base = ["a", "b"];
  for (let i = 0; i < chains; i++) {
    base.push(`t${i}`);
    recipes.push(r(`b+t${i}`, `c${i}d1`));
    kinds[`c${i}d1`] = "substance/metal";
    for (let k = 2; k <= depth; k++) {
      recipes.push(r(`c${i}d${k - 1}+a`, `c${i}d${k}`));
      kinds[`c${i}d${k}`] = "object/toy";
    }
  }
  return tinyBundle(recipes, base, kinds);
}

/** Two sub-kinds one make away: m{i} = b + t{i} (metal), g{i} = a + t{i} (dish), `n` of each. */
export function twoKindBundle(n: number): ThemeBundle {
  const recipes: CombineRecipe[] = [];
  const kinds: Record<string, string> = {};
  const base = ["a", "b"];
  for (let i = 0; i < n; i++) {
    base.push(`t${i}`);
    recipes.push(r(`b+t${i}`, `m${i}`), r(`a+t${i}`, `g${i}`));
    kinds[`m${i}`] = "substance/metal";
    kinds[`g${i}`] = "food/dish";
  }
  return tinyBundle(recipes, base, kinds);
}
