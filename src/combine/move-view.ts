/**
 * What a thin Combine client would be sent after one server-applied move
 * (T-0528 spike). Not wired into the web client: only the dev-only
 * `/api/combine/runs/[id]/move` route uses it.
 *
 * The server keeps the whole `GameState`; the client gets a view with the
 * dealer's future and internals taken out:
 *   - `rng` and `initialSeed`: together they predict every future deal.
 *   - `lastSnapshot`: a whole second state (rng included). The client only
 *     needs to know whether undo is available, so it becomes `canUndo`.
 *   - Dealer bookkeeping the UI never reads: `madeCountsEma`, `recentMakes`,
 *     `recentTrays`, `novelty`, `manifestPartnerBias`, `scripted`.
 *   - `lifetimeKnown`: the player's own collection, which the client
 *     already has from `/api/combine/collection`; resending it every move
 *     is the biggest avoidable cost for a returning player.
 */

import type { GameState } from "./engine";

/** Fields of `GameState` a thin client never receives. */
export const HIDDEN_FIELDS = [
  "rng",
  "initialSeed",
  "lastSnapshot",
  "madeCountsEma",
  "recentMakes",
  "recentTrays",
  "novelty",
  "manifestPartnerBias",
  "scripted",
  "lifetimeKnown",
] as const;

type Hidden = (typeof HIDDEN_FIELDS)[number];

export type ClientView = Omit<GameState, Hidden> & { canUndo: boolean };

/** The client-visible slice of a run state. */
export function clientView(state: GameState): ClientView {
  const out: Record<string, unknown> = {};
  const hidden: ReadonlySet<string> = new Set(HIDDEN_FIELDS);
  for (const [k, v] of Object.entries(state)) {
    if (!hidden.has(k)) out[k] = v;
  }
  out.canUndo = state.undos > 0 && state.lastSnapshot != null && !state.over;
  return out as ClientView;
}

/**
 * A top-level diff between two views: the keys whose JSON changed, with
 * their new values, and the keys that went away. Coarse on purpose (a
 * changed board ships the whole board array), which is what a first real
 * design would likely do; per-cell patches would shave more.
 */
export interface ViewDiff {
  set: Record<string, unknown>;
  unset: string[];
}

/** JSON with object keys sorted. States read back from Postgres come out
 *  of `jsonb` with their keys reordered, so plain `JSON.stringify` would
 *  call an unchanged crumble counter changed. */
export function stableJson(v: unknown): string {
  return JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Record<string, unknown>)[k]]))
      : x,
  );
}

export function diffViews(prev: ClientView, next: ClientView): ViewDiff {
  const a = prev as unknown as Record<string, unknown>;
  const b = next as unknown as Record<string, unknown>;
  const set: Record<string, unknown> = {};
  const unset: string[] = [];
  for (const [k, v] of Object.entries(b)) {
    if (!(k in a) || stableJson(a[k]) !== stableJson(v)) set[k] = v;
  }
  for (const k of Object.keys(a)) if (!(k in b)) unset.push(k);
  return { set, unset };
}

/** Apply a diff to a view, as a client would. */
export function applyDiff(prev: ClientView, diff: ViewDiff): ClientView {
  const out = { ...(prev as unknown as Record<string, unknown>), ...diff.set };
  for (const k of diff.unset) delete out[k];
  return out as unknown as ClientView;
}
