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

import { computeMastery } from "@made-of/core/combine/engine/preview";
import { affordances, catalog, itemIds, thinClientView } from "@made-of/core/combine/engine/thin";
import { hasHistory, type GameState } from "@/combine/engine";
import type { ThemeBundle } from "@/combine/types";
import { catalogueByKind } from "@/combine/data";

export { affordances, catalog, itemIds, thinClientView, type Affordances, type CatalogItem, type ReadyRecipe } from "@made-of/core/combine/engine/thin";

const NO_SIGS: ReadonlySet<string> = new Set();

/** `?view=thin` on /runs/start and /runs/[id]/finish: answer with the
 *  client view instead of the full state (T-0557). Off by default, so the
 *  web client (which runs the reducer locally and needs rng and seed) is
 *  unchanged. */
export function wantsThinView(req: Request): boolean {
  return new URL(req.url).searchParams.get("view") === "thin";
}

/** The whole thin view of a run: what GET /move answers and what
 *  `?view=thin` adds to /runs/start. */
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
