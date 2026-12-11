/**
 * What a thin Combine client (the native app, D14, T-0547) is sent: the
 * run's client view (no rng, seed, undo snapshot or dealer bookkeeping),
 * affordances worked out from the recipes it never sees, and a catalog of
 * the items it has to draw (name, tier, kind, slug, symbol; never
 * recipes). Shared by `/runs/[id]/move`, `/runs/start` and `/runs/[id]/finish`
 * (opt-in `?view=thin`, T-0557) and the detail card and collection routes.
 * The DB-bound halves (the bundle cache, loading a run and a collection)
 * are in thin-view-db.ts.
 *
 * Read-only helpers: nothing here runs the reducer or writes a run.
 */

import { clientView } from "@made-of/core/combine/move-view";
import { computeMastery, computePreview, type Preview } from "@/components/combine/board-parts/types";

const NO_SIGS: ReadonlySet<string> = new Set();
import { hasHistory, type GameState } from "@/combine/engine";
import type { ThemeBundle } from "@/combine/types";
import { catalogueByKind } from "@/combine/data";
import { reachableNow } from "@/combine/progression";
import { matchOn } from "@/combine/match";
import { isFinishedThing } from "@/combine/missions";
import { MISSION_EXAMPLES_SHOWN, knownNewestFirst, missionExamples } from "@made-of/core/combine/mission-examples";

/** `?view=thin` on /runs/start and /runs/[id]/finish: answer with the
 *  client view instead of the full state (T-0557). Off by default, so the
 *  web client (which runs the reducer locally and needs rng and seed) is
 *  unchanged. */
export function wantsThinView(req: Request): boolean {
  return new URL(req.url).searchParams.get("view") === "thin";
}

/** A recipe whose ingredients are all in play (the web's RecipesButton,
 *  T-0397): the output only once the player has made it this run (the web
 *  shows "?" otherwise), and where its ingredients sit, for the highlight. */
export interface ReadyRecipe {
  id: string;
  out: string | null;
  board: number[];
  tray: number[];
  hold: number[];
}

export interface Affordances {
  targets: Record<string, Record<number, Preview>>;
  promote: number[];
  /** Board cell → how many things its tile can promote into, when more than one (the badge's number). */
  promoteN: Record<number, number>;
  ready: ReadyRecipe[];
  /** Per tray/hold tile (`tray:0`), the occupied cells where dropping it
   *  would combine (any recipe, found or not): the drag ghost's ✓ / ✕, as
   *  the web's captureOver works it out with matchOn. Empty cells are
   *  always ✓. */
  onOk: Record<string, number[]>;
  /** Kind and ship mission id → up to MISSION_EXAMPLES_SHOWN items the
   *  player already knows that would count (the web's Journey sheet,
   *  T-0594). Only this run's finds and the collection, never the rest of
   *  the kind; missions with none are left out. */
  missionExamples: Record<number, string[]>;
  /** Make-mission target id → its fact, for the Journey sheet's item card
   *  (the web's MissionCard, T-0610). The target is already named by the
   *  mission; at most one fact per open mission. */
  missionFacts: Record<string, string>;
}

/** A stable token for a recipe the player may not have made: recipe ids
 *  can spell out their output (`recipe-butter-milk`), so the ready list
 *  keys on a hash instead (FNV-1a, 32-bit). */
function opaqueId(id: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `r${(h >>> 0).toString(36)}`;
}

/** What a thin client needs to draw affordances without the recipe list:
 *  for each tray and hold tile, the cells where it makes something the
 *  player already knows (the drop-target glow), and which board cells can
 *  be promoted (the promote badge). */
export function affordances(bundle: ThemeBundle, state: GameState, scopeKnown: readonly string[] = []): Affordances {
  const known = scopeKnown.length ? [...(state.lifetimeKnown ?? []), ...scopeKnown] : state.lifetimeKnown ?? [];
  const targets: Record<string, Record<number, Preview>> = {};
  const add = (source: "tray" | "hold", tiles: Array<string | null>) => {
    tiles.forEach((t, slot) => {
      if (t == null) return;
      const p = computePreview(bundle, state, { source, slot }, known);
      if (p.size) targets[`${source}:${slot}`] = Object.fromEntries(p);
    });
  };
  add("tray", state.tray);
  add("hold", state.hold);
  const onOk: Record<string, number[]> = {};
  const verdicts = (source: "tray" | "hold", tiles: Array<string | null>) => {
    tiles.forEach((t, slot) => {
      if (t == null) return;
      const cells: number[] = [];
      state.board.forEach((id, cell) => {
        if (id != null && matchOn(bundle, state.board, cell, t, state.n)) cells.push(cell);
      });
      if (cells.length) onOk[`${source}:${slot}`] = cells;
    });
  };
  verdicts("tray", state.tray);
  verdicts("hold", state.hold);
  const promote: number[] = [];
  const promoteN: Record<number, number> = {};
  state.board.forEach((id, cell) => {
    if (!id) return;
    const n = (bundle.byIngredient.get(id) ?? []).reduce((k, r) => (r.all.length === 1 && r.all[0] === id ? k + 1 : k), 0);
    if (n > 0) promote.push(cell);
    if (n > 1) promoteN[cell] = n;
  });
  const found = new Set(state.found);
  const ready = reachableNow(bundle, state.board, state.tray, state.hold).map((r): ReadyRecipe => {
    const need = new Map<string, number>();
    for (const ing of r.all) need.set(ing, (need.get(ing) ?? 0) + 1);
    const take = (list: ReadonlyArray<string | null>) => {
      const hit: number[] = [];
      list.forEach((v, i) => {
        const n = v ? (need.get(v) ?? 0) : 0;
        if (v && n > 0) {
          hit.push(i);
          need.set(v, n - 1);
        }
      });
      return hit;
    };
    return { id: opaqueId(r.id), out: found.has(r.out) ? r.out : null, board: take(state.board), tray: take(state.tray), hold: take(state.hold) };
  });
  const examples: Record<number, string[]> = {};
  if (state.missions?.some((m) => m.kind === "kind" || m.kind === "ship")) {
    const knownIds = knownNewestFirst(state.found, known, (id) => bundle.items.has(id));
    for (const m of state.missions) {
      const ids = missionExamples(
        m,
        knownIds,
        (id) => bundle.items.get(id)?.kind,
        (id) => isFinishedThing(bundle, id),
      ).slice(0, MISSION_EXAMPLES_SHOWN);
      if (ids.length) examples[m.id] = ids;
    }
  }
  const facts: Record<string, string> = {};
  for (const m of state.missions ?? []) {
    const fact = m.kind === "make" && m.target ? bundle.items.get(m.target)?.fact : undefined;
    if (fact && m.target) facts[m.target] = fact;
  }
  return { targets, promote, promoteN, ready, onOk, missionExamples: examples, missionFacts: facts };
}

/** What a thin client needs to draw an item: never recipes. */
export interface CatalogItem {
  name: string;
  slug: string;
  tier: string;
  kind: string;
  symbol: string | null;
  /** Used as a tool ("made with") somewhere: the tray's tool badge. */
  tool?: true;
}

/** Every bundle item id found anywhere in `values` (strings, array
 *  entries, object keys and values), e.g. a view, events, affordances. */
export function itemIds(bundle: ThemeBundle, values: unknown[]): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === "string") {
      if (bundle.items.has(v)) out.add(v);
    } else if (Array.isArray(v)) {
      for (const x of v) walk(x);
    } else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (bundle.items.has(k)) out.add(k);
        walk(x);
      }
    }
  };
  for (const v of values) walk(v);
  return out;
}

export function catalog(bundle: ThemeBundle, ids: Iterable<string>, skip?: ReadonlySet<string>) {
  const items: Record<string, CatalogItem> = {};
  for (const id of ids) {
    if (skip?.has(id)) continue;
    const it = bundle.items.get(id);
    if (!it) continue;
    items[id] = {
      name: it.name,
      slug: it.slug,
      tier: it.tier,
      kind: it.kind,
      symbol: it.symbol,
      ...(bundle.tools.has(id) ? { tool: true as const } : {}),
    };
  }
  return items;
}

/** The whole thin view of a run: what GET /move answers and what
 *  `?view=thin` adds to /runs/start. */
/**
 * The client view for the thin client, with the open picker cut down to
 * what it shows (T-0557): an output only once the player knows it (this
 * run, the endless lifetime, or `scopeKnown`: the web's knownIds), and ingredients only for the
 * "which recipe" picker, whose ingredients are tiles on the board. The
 * web hides the rest client-side; the app never receives it (D14). The
 * order is the engine's (known first, the unknown shuffled by the run's
 * rng), and the player picks by index, as `choose` takes it.
 */
export function thinClientView(state: GameState, scopeKnown: readonly string[] = []) {
  const view = clientView(state);
  const c = state.choosing;
  if (!c) return view;
  const known = new Set<string>([...state.found, ...(state.lifetimeKnown ?? []), ...scopeKnown]);
  const ingredients = c.kind === "ingredients";
  return {
    ...view,
    choosing: {
      kind: ingredients ? ("ingredients" as const) : ("outputs" as const),
      cancellable: !!c.cancellable,
      mult: c.mult,
      cells: [...c.cells],
      ...(c.optionCells ? { optionCells: c.optionCells.map((x) => [...x]) } : {}),
      options: c.options.map((r) => ({ out: known.has(r.out) ? r.out : null, all: ingredients ? [...r.all] : [] })),
    },
  };
}

/**
 * `scopeKnown` is the player's collection in the run's scope when the state
 * doesn't carry it: a daily run has no `lifetimeKnown` (endless only), so
 * the server passes the daily collection (T-0617), matching the web's
 * knownIds (found + the run-scope collection).
 */
export function thinView(bundle: ThemeBundle, state: GameState, scopeKnown: readonly string[] = []) {
  const view = thinClientView(state, scopeKnown);
  const afford = affordances(bundle, state, scopeKnown);
  return { state: view, affordances: afford, items: catalog(bundle, itemIds(bundle, [view, afford])) };
}

/* ---------- read views for the thin client (T-0557) ---------- */

const sigOf = (all: readonly string[]) => [...all].sort().join("+");

/**
 * The detail card for one item in a run, revealing only what the player
 * has earned, by the web card's rules (DetailCard.tsx): recipes only for
 * a known item and only those whose ingredients are all known (or raw);
 * "goes into" names only found outputs and counts the rest; the Explore
 * link only once every neighbour it would show is known.
 */
export function itemDetail(
  bundle: ThemeBundle,
  state: GameState,
  id: string,
  collection: { found: ReadonlyMap<string, number>; signatures: ReadonlyMap<string, ReadonlySet<string>> },
) {
  const item = bundle.items.get(id);
  if (!item) return null;
  const known = new Set<string>(state.found);
  for (const k of collection.found.keys()) known.add(k);
  const base = new Set(bundle.base);
  const isKnown = known.has(id);
  const madeSigs = collection.signatures.get(id);
  const rows: { all: string[]; used: boolean; made: boolean; recipeId: string | null }[] = [];
  const seen = new Set<string>();
  if (isKnown) {
    for (const r of bundle.recipes) {
      if (r.out !== id || !r.all.every((p) => known.has(p) || base.has(p))) continue;
      const sig = sigOf(r.all);
      if (seen.has(sig)) continue;
      seen.add(sig);
      rows.push({ all: r.all.slice(), used: false, made: !!madeSigs?.has(sig), recipeId: r.id || null });
    }
  }
  const playerRecipe = state.howMade?.[id];
  if (playerRecipe) {
    const sig = sigOf(playerRecipe);
    const row = rows.find((r) => sigOf(r.all) === sig);
    if (row) {
      row.used = true;
      row.made = true;
    } else rows.push({ all: playerRecipe.slice(), used: true, made: true, recipeId: null });
  }
  const lore = isKnown && item.lore && rows.length === 0 ? item.lore.filter((p) => bundle.items.has(p)) : null;
  const madeFrom = playerRecipe ?? rows[0]?.all ?? lore;
  const outs = [...new Set((bundle.byIngredient.get(id) ?? []).filter((r) => r.out !== id).map((r) => r.out))];
  const foundOuts = outs.filter((o) => known.has(o));
  const canExplore = isKnown && !!madeFrom && madeFrom.every((p) => known.has(p)) && foundOuts.length === outs.length;
  const pull =
    hasHistory(state.mode) && !state.over && state.history.includes(id) && !bundle.terminal.has(id)
      ? {
          left: state.pulls,
          blocked:
            state.pulls <= 0
              ? "No pulls left. Making new things earns more."
              : !state.hold.some((v) => v == null)
                ? "Your hold is full. Place something from it first."
                : bundle.tools.has(id) && [...state.board, ...state.tray, ...state.hold].includes(id)
                  ? "This tool is already in play."
                  : null,
        }
      : null;
  const shown = foundOuts.slice(0, 6);
  const refs = new Set<string>([id, ...rows.flatMap((r) => r.all), ...(lore ?? []), ...shown]);
  return {
    item: { id, name: item.name, slug: item.slug, tier: item.tier, kind: item.kind, symbol: item.symbol, fact: item.fact || null },
    known: isKnown,
    recipes: rows,
    lore,
    goesInto: shown,
    goesIntoMore: outs.length - foundOuts.length,
    canExplore,
    pull,
    items: catalog(bundle, refs),
  };
}

/**
 * The collection book for a run's theme (the web's CollectionBook): every
 * collectable (outputs and raw ingredients) grouped by kind, with the
 * player's finds named and the rest only counted, so the book never
 * spoils an undiscovered item. Finds are the lifetime collection in the
 * run's scope plus this run's (fast runs never persist, so not those).
 */
export function collectionBook(
  bundle: ThemeBundle,
  state: GameState,
  collection: { found: ReadonlyMap<string, number>; signatures?: ReadonlyMap<string, ReadonlySet<string>> },
) {
  const collectables = new Set<string>([...bundle.outputs, ...bundle.base]);
  const finds = new Map<string, number>();
  for (const [k, t] of collection.found) if (collectables.has(k)) finds.set(k, t);
  if (state.mode !== "fast") {
    const now = Date.now();
    for (const k of state.found) if (!finds.has(k) && collectables.has(k)) finds.set(k, now);
  }
  const known = new Set<string>([...finds.keys(), ...bundle.base]);
  const kinds = catalogueByKind(bundle).kinds.map(({ kind, items }) => ({
    kind,
    total: items.length,
    found: items.filter((x) => finds.has(x)),
    /** Every collectable, in the book's order: the web draws the ones not
     *  found yet as faded pictograms, so their names are no secret. */
    all: items,
  }));
  return {
    theme: { code: state.theme, name: state.daily ? "Daily" : bundle.theme.name },
    total: collectables.size,
    got: finds.size,
    kinds,
    foundAt: Object.fromEntries(finds),
    thisRun: state.found.filter((x) => collectables.has(x)),
    madeCounts: state.madeCounts,
    /** The web book's mastery (computeMastery): per found item with any
     *  recipe the player can see, how many of those they've made. */
    mastery: Object.fromEntries(
      [...finds.keys()].flatMap((id) => {
        const m = computeMastery(bundle, id, known, collection.signatures?.get(id) ?? NO_SIGS);
        return m.available > 0 ? [[id, m]] : [];
      }),
    ),
    /** The end card's "N of M things discovered in <theme> so far": outputs only. */
    discovered: { got: [...finds.keys()].filter((k) => bundle.outputs.has(k)).length, total: bundle.outputs.size, theme: bundle.theme.name },
    items: catalog(bundle, collectables),
  };
}
