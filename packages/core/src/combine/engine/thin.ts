/**
 * What a Combine client draws besides the view (T-0645: moved from the
 * server's thin-view so the app works it out locally from the same code):
 * the affordances, the item catalog and the client view with the picker
 * cut down to what it shows.
 */

import { clientView } from "../move-view";
import { MISSION_EXAMPLES_SHOWN, knownNewestFirst, missionExamples } from "../mission-examples";
import type { GameState } from "./engine";
import type { ThemeBundle } from "./bundle";
import { reachableNow } from "./progression";
import { matchOn } from "./match";
import { isFinishedThing } from "./missions";
import { computePreview, type Preview } from "./preview";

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
   *  always ✓. While a Move is left, board tiles too (`board:3`, T-0665):
   *  where moving that tile would combine. */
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
  // Move (T-0665): the board tiles each board tile would combine on if
  // moved there, read with the tile lifted from its own cell. Only while a
  // Move is left to spend.
  if (state.mv > 0) {
    state.board.forEach((t, from) => {
      if (t == null) return;
      const lifted = state.board.slice();
      lifted[from] = null;
      const cells: number[] = [];
      lifted.forEach((id, cell) => {
        if (id != null && matchOn(bundle, lifted, cell, t, state.n)) cells.push(cell);
      });
      if (cells.length) onOk[`board:${from}`] = cells;
    });
  }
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
        (id) => [bundle.items.get(id)?.kind, bundle.items.get(id)?.subkind],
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
  /** The sub-kind and its label, when the item has one (T-0813). */
  subkind?: string;
  subkindLabel?: string;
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
      ...(it.subkind ? { subkind: it.subkind } : {}),
      ...(it.subkind && it.subkindLabel ? { subkindLabel: it.subkindLabel } : {}),
    };
  }
  return items;
}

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

