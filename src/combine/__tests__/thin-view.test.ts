/**
 * Thin-client views (T-0557): what the native app is sent instead of the
 * theme bundle. Nothing about a recipe the player hasn't found may leak.
 */

import { describe, expect, it } from "vitest";
import { newGame, type GameState } from "../engine";
import { isFinishedThing, type Mission } from "../missions";
import { HIDDEN_FIELDS } from "@made-of/core/combine/move-view";
import { cardEvidence, catalog, collectionBook, itemDetail, itemIds, thinClientView, thinView, wantsThinView, type CardLinkRow } from "../thin-view";
import { loadBundle, loadFixtures } from "./run-fixtures/format";

const fixture = loadFixtures().find((f) => f.name === "endless-returning-large")!;
const bundle = loadBundle(fixture.bundle);
const fresh = (): GameState => structuredClone(newGame(fixture.start.theme, bundle, fixture.start).state);
const none = { found: new Map<string, number>(), signatures: new Map<string, ReadonlySet<string>>() };
const base = new Set(bundle.base);
/** A recipe made only of raw things, and its output. */
const simple = bundle.recipes.find((r) => r.all.every((p) => base.has(p)) && !base.has(r.out))!;
const sig = (all: readonly string[]) => [...all].sort().join("+");

describe("thin view", () => {
  it("opts in with ?view=thin only", () => {
    expect(wantsThinView(new Request("http://x/api/combine/runs/start?view=thin"))).toBe(true);
    expect(wantsThinView(new Request("http://x/api/combine/runs/start"))).toBe(false);
    expect(wantsThinView(new Request("http://x/api/combine/runs/start?view=full"))).toBe(false);
  });

  it("sends the client view and an item for every tile, never the dealer's internals or recipes", () => {
    const state = fresh();
    const out = thinView(bundle, state);
    for (const k of HIDDEN_FIELDS) expect(out.state, k).not.toHaveProperty(k);
    for (const id of [...state.board, ...state.tray, ...state.hold]) {
      if (id) expect(out.items[id], id).toMatchObject({ name: bundle.items.get(id)!.name });
    }
    expect(JSON.stringify(out)).not.toContain('"recipes"');
    expect(out.affordances.promote.every((c) => state.board[c] != null)).toBe(true);
    for (const [c, n] of Object.entries(out.affordances.promoteN)) {
      expect(out.affordances.promote).toContain(Number(c));
      expect(n).toBeGreaterThan(1);
    }
  });

  it("lists ready recipes with where their ingredients sit, naming only outputs made this run", () => {
    const state = fresh();
    const empty = state.board.findIndex((c) => c == null);
    state.board.fill(null);
    state.tray = state.tray.map(() => null);
    state.hold = state.hold.map(() => null);
    simple.all.forEach((p, i) => (state.board[empty + i] = p));
    const same = (r: { board: number[] }) => r.board.map((c) => state.board[c]).sort().join("+") === [...simple.all].sort().join("+");
    const ready = thinView(bundle, state).affordances.ready.find(same)!;
    // Keyed by an opaque token: recipe ids can spell out their output.
    expect(ready.id).not.toContain(simple.id);
    expect(thinView(bundle, state).affordances.ready.find(same)!.id).toBe(ready.id);
    expect(ready.out).toBeNull();
    expect(ready.board.map((c) => state.board[c]).sort()).toEqual([...simple.all].sort());
    expect(ready.tray).toEqual([]);
    state.found = [simple.out];
    const named = thinView(bundle, state);
    expect(named.affordances.ready.find(same)!.out).toBe(simple.out);
    expect(named.items[simple.out]).toBeTruthy();
  });

  it("marks the occupied cells a tray or hold tile would combine on, found or not", () => {
    const two = bundle.recipes.find((r) => r.all.length === 2 && r.all[0] !== r.all[1])!;
    const state = fresh();
    state.board.fill(null);
    state.tray = state.tray.map(() => null);
    state.hold = state.hold.map(() => null);
    state.found = [];
    state.lifetimeKnown = [];
    state.board[7] = two.all[0];
    state.board[20] = "__nothing__";
    state.tray[0] = two.all[1];
    state.hold[0] = two.all[1];
    const aff = thinView(bundle, state).affordances;
    expect(aff.onOk["tray:0"]).toEqual([7]);
    expect(aff.onOk["hold:0"]).toEqual([7]);
    // Not known yet, so no glow: the verdict doesn't depend on discovery.
    expect(aff.targets["tray:0"]?.[7]).toBeUndefined();
    state.board[7] = "__nothing__";
    expect(thinView(bundle, state).affordances.onOk["tray:0"]).toBeUndefined();
  });

  it("marks where a board tile would combine if moved, only while a Move is left (T-0665)", () => {
    const two = bundle.recipes.find((r) => r.all.length === 2 && r.all[0] !== r.all[1])!;
    const state = fresh();
    state.board.fill(null);
    state.tray = state.tray.map(() => null);
    state.hold = state.hold.map(() => null);
    state.board[3] = two.all[1];
    state.board[7] = two.all[0];
    state.board[20] = "__nothing__";
    state.mv = 1;
    const aff = thinView(bundle, state).affordances;
    expect(aff.onOk["board:3"]).toContain(7);
    expect(aff.onOk["board:3"]).not.toContain(20);
    // Never its own cell: the tile is lifted from it.
    expect(aff.onOk["board:3"]).not.toContain(3);
    expect(aff.onOk["board:20"]).toBeUndefined();
    state.mv = 0;
    expect(Object.keys(thinView(bundle, state).affordances.onOk).some((k) => k.startsWith("board:"))).toBe(false);
  });

  it("make missions carry their target's fact for the item card, and only theirs (T-0610)", () => {
    const state = fresh();
    const withFact = [...bundle.items].filter(([, it]) => it.fact).map(([id]) => id);
    const mission = (id: number, k: Mission["kind"], target: string | null): Mission => ({ id, kind: k, target, need: 1, have: 0, reward: 150, helper: null, dealtAt: 0, turns: 6 });
    state.missions = [mission(1, "make", withFact[0]), mission(2, "kind", bundle.items.get(withFact[1])!.kind), mission(3, "fresh", null)];
    const facts = thinView(bundle, state).affordances.missionFacts;
    expect(facts).toEqual({ [withFact[0]]: bundle.items.get(withFact[0])!.fact });
    state.missions = null;
    expect(thinView(bundle, state).affordances.missionFacts).toEqual({});
  });

  it("kind and ship missions carry examples the player knows, newest first, never the rest of the kind (T-0594)", () => {
    const state = fresh();
    // A kind with at least seven items in the bundle, so some stay unknown.
    const byKind = new Map<string, string[]>();
    for (const [id, it] of bundle.items) byKind.set(it.kind, [...(byKind.get(it.kind) ?? []), id]);
    const [kind, ids] = [...byKind].find(([, v]) => v.length >= 7 && !v.some((id) => isFinishedThing(bundle, id)))!;
    const finished = [...bundle.items.keys()].filter((id) => isFinishedThing(bundle, id));
    const mission = (id: number, k: Mission["kind"], target: string | null): Mission => ({ id, kind: k, target, need: 2, have: 0, reward: 200, helper: null, dealtAt: 0, turns: null });
    state.missions = [mission(1, "kind", kind), mission(2, "ship", null), mission(3, "make", ids[0])];
    state.found = [ids[0], ids[1]];
    state.lifetimeKnown = [ids[2], ids[1], ids[3], ids[4], ids[5], "__not_in_bundle__"];
    const out = thinView(bundle, state);
    // This run's finds newest first, then the collection; five at most.
    expect(out.affordances.missionExamples[1]).toEqual([ids[1], ids[0], ids[2], ids[3], ids[4]]);
    expect(out.affordances.missionExamples[3]).toBeUndefined();
    for (const id of out.affordances.missionExamples[1]) expect(out.items[id], id).toBeTruthy();
    // Nothing unknown: ids[6] is of the kind but not found.
    expect(out.affordances.missionExamples[1]).not.toContain(ids[6]);
    // Ship: only known finished things.
    expect(out.affordances.missionExamples[2]).toBeUndefined();
    state.lifetimeKnown = [finished[0]];
    expect(thinView(bundle, state).affordances.missionExamples[2]).toEqual([finished[0]]);
    // No kind or ship mission, nothing sent.
    state.missions = [mission(3, "make", ids[0])];
    expect(thinView(bundle, state).affordances.missionExamples).toEqual({});
  });

  it("cuts an open picker down to what it shows: known outputs, and ingredients only for which-recipe", () => {
    const [a, b] = bundle.recipes.filter((r) => r.all.length === 2).slice(0, 2);
    const state = fresh();
    state.found = [a.out];
    state.lifetimeKnown = [];
    state.choosing = { options: [a, b], cells: [0, 1], mult: 1, kind: "ingredients", optionCells: [[0, 1], [0, 2]] };
    const c = thinClientView(state).choosing!;
    expect(c).toMatchObject({ kind: "ingredients", cancellable: false, optionCells: [[0, 1], [0, 2]] });
    expect(c.options).toEqual([{ out: a.out, all: a.all }, { out: null, all: b.all }]);
    // Lifetime finds count as known, as on the web; the outputs picker sends no ingredients.
    state.lifetimeKnown = [b.out];
    state.choosing = { options: [a, b], cells: [0, 1], mult: 1, cancellable: true };
    expect(thinClientView(state).choosing!.options).toEqual([{ out: a.out, all: [] }, { out: b.out, all: [] }]);
    state.found = [];
    state.lifetimeKnown = [];
    const out = thinView(bundle, state);
    expect(out.state.choosing!.options.every((o) => o.out === null)).toBe(true);
    if (!state.board.includes(a.out) && !state.tray.includes(a.out) && !state.hold.includes(a.out)) expect(out.items[a.out]).toBeUndefined();
  });

  it("a daily run's own collection counts as known in the picker and the glow (T-0617)", () => {
    const [a, b] = bundle.recipes.filter((r) => r.all.length === 2).slice(0, 2);
    const state = fresh();
    state.found = [];
    state.lifetimeKnown = [];
    state.choosing = { options: [a, b], cells: [0, 1], mult: 1, cancellable: true };
    // Without the scope collection (a daily run carries no lifetimeKnown), nothing is named.
    expect(thinView(bundle, state).state.choosing!.options.map((o) => o.out)).toEqual([null, null]);
    // With it, what the player has found in that scope is named, and only that.
    const out = thinView(bundle, state, [b.out]);
    expect(out.state.choosing!.options.map((o) => o.out)).toEqual([null, b.out]);
    expect(out.items[b.out]).toBeDefined();
    expect(thinClientView(state, [a.out, b.out]).choosing!.options.map((o) => o.out)).toEqual([a.out, b.out]);
  });

  it("finds item ids in keys and values, and the catalog skips what the client has", () => {
    const [a, b] = [...bundle.items.keys()];
    expect([...itemIds(bundle, [{ [a]: [b, "nope"] }])].sort()).toEqual([a, b].sort());
    const items = catalog(bundle, [a, b, "nope"], new Set([b]));
    expect(Object.keys(items)).toEqual([a]);
    const tool = [...bundle.tools][0];
    if (tool) expect(catalog(bundle, [tool])[tool].tool).toBe(true);
  });
});

describe("detail card", () => {
  it("is null for an item outside the theme", () => {
    expect(itemDetail(bundle, fresh(), "no-such-item", none)).toBeNull();
  });

  it("names nothing the player hasn't found", () => {
    const d = itemDetail(bundle, fresh(), simple.out, none)!;
    expect(d.known).toBe(false);
    expect(d.recipes).toEqual([]);
    expect(d.goesInto).toEqual([]);
    expect(d.lore).toBeNull();
    expect(d.canExplore).toBe(false);
    expect(Object.keys(d.items)).toEqual([simple.out]);
    const outs = new Set((bundle.byIngredient.get(simple.out) ?? []).filter((r) => r.out !== simple.out).map((r) => r.out));
    expect(d.goesIntoMore).toBe(outs.size);
  });

  it("shows known recipes, marks the one made before and the one used this run", () => {
    const state = fresh();
    state.found = [simple.out];
    const made = { found: new Map([[simple.out, 1]]), signatures: new Map([[simple.out, new Set([sig(simple.all)])]]) };
    const d = itemDetail(bundle, state, simple.out, made)!;
    expect(d.known).toBe(true);
    const row = d.recipes.find((r) => sig(r.all) === sig(simple.all))!;
    expect(row).toMatchObject({ made: true, used: false });
    for (const p of simple.all) expect(d.items[p]).toBeTruthy();

    state.howMade = { [simple.out]: simple.all.slice() };
    const used = itemDetail(bundle, state, simple.out, none)!;
    expect(used.recipes.find((r) => sig(r.all) === sig(simple.all))).toMatchObject({ used: true, made: true });
  });

  it("adds this run's recipe even when the bundle no longer has it", () => {
    const state = fresh();
    state.found = [simple.out];
    state.howMade = { [simple.out]: [...simple.all, simple.all[0]] };
    const d = itemDetail(bundle, state, simple.out, none)!;
    expect(d.recipes.some((r) => r.used && r.all.length === simple.all.length + 1)).toBe(true);
  });

  it("links to Explore only once every neighbour is known", () => {
    const state = fresh();
    const outs = [...new Set((bundle.byIngredient.get(simple.out) ?? []).filter((r) => r.out !== simple.out).map((r) => r.out))];
    state.found = [simple.out, ...simple.all];
    expect(itemDetail(bundle, state, simple.out, none)!.canExplore).toBe(outs.length === 0);
    state.found.push(...outs);
    const d = itemDetail(bundle, state, simple.out, none)!;
    expect(d.canExplore).toBe(true);
    expect(d.goesInto.length).toBe(Math.min(6, outs.length));
    expect(d.goesIntoMore).toBe(0);
  });

  it("offers a history pull with the reason it's blocked", () => {
    const state = fresh();
    const id = state.history.find((h) => !bundle.terminal.has(h) && !bundle.tools.has(h));
    if (!id) return;
    expect(itemDetail(bundle, state, id, none)!.pull).toMatchObject({ left: state.pulls });
    state.pulls = 0;
    expect(itemDetail(bundle, state, id, none)!.pull!.blocked).toMatch(/No pulls left/);
    state.pulls = 1;
    state.hold = state.hold.map(() => id);
    expect(itemDetail(bundle, state, id, none)!.pull!.blocked).toMatch(/hold is full/);
    state.over = true;
    expect(itemDetail(bundle, state, id, none)!.pull).toBeNull();
  });

  it("falls back to the knowledge base's story for a known item with no shown recipe", () => {
    const withLore = [...bundle.items.values()].find((it) => it.lore?.length && !bundle.recipes.some((r) => r.out === it.id));
    if (!withLore) return;
    const state = fresh();
    state.found = [withLore.id];
    const d = itemDetail(bundle, state, withLore.id, none)!;
    expect(d.recipes).toEqual([]);
    expect(d.lore).toEqual(withLore.lore!.filter((p) => bundle.items.has(p)));
  });
});

describe("collection book", () => {
  it("names finds and only counts the rest", () => {
    const state = fresh();
    state.found = [simple.out];
    const book = collectionBook(bundle, state, { found: new Map([[simple.all[0], 5]]) });
    expect(book.got).toBe(2);
    expect(book.kinds.reduce((n, k) => n + k.total, 0)).toBe(book.total);
    expect(book.kinds.flatMap((k) => k.found).sort()).toEqual([simple.out, simple.all[0]].sort());
    expect(Object.keys(book.items).length).toBe(book.total);
    for (const k of book.kinds) expect(k.all.length).toBe(k.total);
    expect(book.foundAt[simple.all[0]]).toBe(5);
    expect(book.thisRun).toEqual([simple.out]);
    expect(book.theme.name).toBe(bundle.theme.name);
    expect(book.discovered).toEqual({ got: [simple.out, simple.all[0]].filter((x) => bundle.outputs.has(x)).length, total: bundle.outputs.size, theme: bundle.theme.name });
  });

  it("counts mastery from the signatures made, over the recipes the player can see", () => {
    const state = fresh();
    const sig = [...simple.all].sort().join("+");
    const none2 = collectionBook(bundle, state, { found: new Map([[simple.out, 1]]) });
    expect(none2.mastery[simple.out]).toMatchObject({ made: 0, mastered: false });
    const made = collectionBook(bundle, state, { found: new Map([[simple.out, 1]]), signatures: new Map([[simple.out, new Set([sig])]]) });
    const m = made.mastery[simple.out];
    expect(m.made).toBe(1);
    expect(m.mastered).toBe(m.available === 1);
    expect(made.mastery).not.toHaveProperty(simple.all[0]);
  });

  it("calls a daily's book Daily", () => {
    const state = fresh();
    state.mode = "daily";
    state.daily = "2026-12-10";
    expect(collectionBook(bundle, state, none).theme.name).toBe("Daily");
  });
});

describe("card evidence (T-0762)", () => {
  const known = () => {
    const state = fresh();
    state.found = [simple.out];
    return state;
  };
  /** Something in the theme the player hasn't found, to name in text. */
  const unfound = () => [...bundle.items.values()].find((i) => i.name.length >= 4 && !base.has(i.id) && i.id !== simple.out && !simple.all.includes(i.id))!;
  const link = (over: Partial<CardLinkRow> = {}): CardLinkRow => ({
    recipeId: simple.id,
    itemId: null,
    type: "f",
    targetItemId: simple.all[0],
    confidence: "established",
    note: null,
    evidence: [{ type: "text", stance: "supports", summary: "A plain account.", sources: [{ title: "A review", authors: null, year: 2020, url: "https://example.org", kind: "paper" }] }],
    ...over,
  });

  it("gives nothing for an item the player doesn't know", () => {
    const d = itemDetail(bundle, fresh(), simple.out, none)!;
    const e = cardEvidence(bundle, fresh(), d, none, [link()]);
    expect(e).toMatchObject({ known: false, recipes: [], links: [], withheld: 0 });
  });

  it("shows a shown recipe's links with their evidence and sources, in words", () => {
    const state = known();
    const d = itemDetail(bundle, state, simple.out, none)!;
    const e = cardEvidence(bundle, state, d, none, [link()]);
    const r = e.recipes.find((x) => x.recipeId === simple.id)!;
    expect(r.links).toHaveLength(1);
    expect(r.links[0]).toMatchObject({ item: simple.all[0], word: "made from", confidence: "established" });
    expect(r.links[0].evidence[0]).toMatchObject({ summary: "A plain account.", sources: [{ title: "A review", year: 2020 }] });
    expect(e.items[simple.all[0]]).toBeTruthy();
  });

  it("drops links to things the player hasn't found, and item links that aren't depends-on or comes-from", () => {
    const state = known();
    const other = unfound();
    const d = itemDetail(bundle, state, simple.out, none)!;
    const e = cardEvidence(bundle, state, d, none, [
      link({ targetItemId: other.id }),
      link({ recipeId: null, itemId: simple.out, type: "s", targetItemId: other.id }),
      link({ recipeId: null, itemId: simple.out, type: "f", targetItemId: simple.all[0] }),
      link({ recipeId: null, itemId: simple.out, type: "s", targetItemId: simple.all[0] }),
    ]);
    expect(e.recipes.flatMap((r) => r.links)).toEqual([]);
    expect(e.links.map((l) => [l.word, l.item])).toEqual([["comes from", simple.all[0]]]);
    expect(e.items[other.id]).toBeUndefined();
  });

  it("ignores links of recipes the card doesn't show", () => {
    const state = known();
    const d = itemDetail(bundle, state, simple.out, none)!;
    const e = cardEvidence(bundle, state, d, none, [link({ recipeId: "some-other-recipe" })]);
    expect(e.recipes.flatMap((r) => r.links)).toEqual([]);
  });

  it("withholds text that names something the player hasn't found, until they find it", () => {
    const state = known();
    const other = unfound();
    const text = `Mostly ${other.name.toUpperCase()}s, by weight.`;
    const row = link({ note: `See ${other.name}.`, evidence: [{ ...link().evidence[0], summary: text }] });
    const d = itemDetail(bundle, state, simple.out, none)!;
    const hidden = cardEvidence(bundle, state, d, none, [row]);
    const l = hidden.recipes.find((x) => x.recipeId === simple.id)!.links[0];
    expect(l.evidence[0].summary).toBeNull();
    expect(l.evidence[0].sources).toHaveLength(1);
    expect(l.note).toBeNull();
    expect(hidden.withheld).toBe(1);
    expect(JSON.stringify(hidden)).not.toContain(other.name);

    state.found.push(other.id);
    const shown = cardEvidence(bundle, state, itemDetail(bundle, state, simple.out, none)!, none, [row]);
    expect(shown.recipes.find((x) => x.recipeId === simple.id)!.links[0].evidence[0].summary).toBe(text);
    expect(shown.withheld).toBe(0);
  });
});

describe("sub-kinds (T-0813)", () => {
  it("the catalog, the detail card and the book carry an item's sub-kind and label, and only when it has one", () => {
    const b = loadBundle(fixture.bundle);
    const item = b.items.get(simple.out)!;
    b.items.set(simple.out, { ...item, subkind: "toy", subkindLabel: "Toy" });
    const plain = [...b.items.keys()].find((id) => id !== simple.out)!;
    const cat = catalog(b, [simple.out, plain]);
    expect(cat[simple.out]).toMatchObject({ subkind: "toy", subkindLabel: "Toy" });
    expect(cat[plain]).not.toHaveProperty("subkind");
    expect(cat[plain]).not.toHaveProperty("subkindLabel");
    expect(itemDetail(b, fresh(), simple.out, none)!.item).toMatchObject({ subkind: "toy", subkindLabel: "Toy" });
    expect(collectionBook(b, fresh(), none).items[simple.out]).toMatchObject({ subkindLabel: "Toy" });
  });
});
