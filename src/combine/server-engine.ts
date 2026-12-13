/**
 * Server-side wrapper around the Combine engine (T-0175).
 *
 * The engine (`reduce`, `newGame`) is pure — safe to import on the
 * server. This module adds the bits a server-authoritative run needs:
 *
 * - Loading the right bundle for a (mode, theme, dailyKey) tuple.
 * - Minting a fresh seed on the server.
 * - Replaying a batch of events against a stored state for checkpoint
 *   validation.
 *
 * The client reducer and the server reducer are *the same code*. That's
 * the whole gift: no drift between the two paths, no second
 * implementation to keep in sync. The server simply re-runs the pure
 * reducer with the same inputs the client claims it used, and rejects
 * anything that doesn't match.
 *
 * Deterministic requirements (so server & client agree):
 * - Same bundle (built from the same live snapshot).
 * - Same seed.
 * - Same action sequence.
 * The checkpoint protocol ships the action sequence; bundle + seed come
 * from the DB row.
 */

import { randomInt } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { endlessLevelOf, type CombineRunResult } from "@/lib/stats/combine";
import { buildThemeBundle } from "./data";
import { getActiveDaily } from "./daily-config-db";
import { getDailyPayload } from "./daily-schedule-db";
import { loadAllSeasons } from "./season";
import { getLiveSnapshot } from "@/graph/live";
import { ENGINE_VERSION, newGame, reduce, type Action, type Event, type GameState } from "./engine";
import { dailySeed } from "./rng";
import type { ThemeBundle } from "./types";
import type { ThemeKey, Mode } from "@made-of/core/combine/types";

/** Does a stored run's engine version match the one running now?
 *  Routes should reject a mismatch with 409 + state so the client can
 *  drop its local buffer and start fresh — a mismatch means the stored
 *  state would re-score under a different reducer. See T-0195 /
 *  SECURITY_AUDIT H3c. */
export function isEngineVersionCurrent(stored: number): boolean {
  return stored === ENGINE_VERSION;
}

export { ENGINE_VERSION };

export type ServerMode = "endless" | "fast" | "daily";

/** Build the bundle a server run should play against. Matches the
 *  bundle-construction path in `CombinePageBody.tsx` so client and
 *  server start from identical content. */
export async function bundleForRun(
  mode: ServerMode,
  theme: ThemeKey,
  // Kept for call-site compatibility; the daily bundle no longer varies
  // by day now that guest recipes are gone (T-0382).
  _dailyKey: string | null,
): Promise<ThemeBundle> {
  const live = await getLiveSnapshot();
  const prev = await loadAllSeasons();
  if (mode === "fast") {
    return buildThemeBundle(live.snapshot, theme, prev[theme] ?? 0, "fast");
  }
  if (mode === "endless") {
    return buildThemeBundle(live.snapshot, theme, prev[theme] ?? 0, "endless");
  }
  // Daily: the active daily's config is threaded through so the bundle
  // matches what the page body ships and what the solver verified
  // against. (Guest recipes were removed in T-0382.)
  const activeDaily = await getActiveDaily();
  const config = activeDaily && activeDaily.themeCode === theme ? activeDaily.config : null;
  return buildThemeBundle(live.snapshot, theme, prev[theme] ?? 0, "daily", config);
}

/** Resolve the per-day manifest + dealer partner-bias for today's daily
 *  (T-0240/T-0241/T-0245). Null for non-daily runs; for daily runs,
 *  returns the payload's frozen manifest (or `[]` for pre-manifest
 *  rows) and the bias value from the payload's config. */
export async function dailyManifestForRun(
  theme: ThemeKey,
  dailyKey: string | null,
): Promise<{ manifest: string[]; bonus: string[]; partnerBias: number } | null> {
  if (!dailyKey) return null;
  const payload = await getDailyPayload(theme, dailyKey);
  return {
    manifest: payload?.manifest ?? [],
    bonus: payload?.bonus ?? [],
    partnerBias: payload?.config.manifest?.partnerBias ?? 0,
  };
}

/** Mint a seed for a new server run. Daily runs are keyed by day so
 *  every player gets the same deal; endless/fast get a fresh server
 *  seed each run so RNG can't be grinded. */
export function mintSeed(mode: ServerMode, dailyKey: string | null): number {
  if (mode === "daily" && dailyKey) return dailySeed(dailyKey);
  // crypto.randomInt is a non-biased 32-bit int. Matches the engine's
  // seed space (see rng.ts — only the low 32 bits matter).
  return randomInt(0, 2 ** 31 - 1);
}

/** Build a fresh initial state for a server run. Thin wrapper over
 *  `newGame` that picks sensible defaults and routes `target` for
 *  daily runs. */
export function newServerGame(opts: {
  mode: ServerMode;
  theme: ThemeKey;
  dailyKey: string | null;
  seed: number;
  bundle: ThemeBundle;
  /** Daily manifest ids. Frozen onto `GameState.manifest` so the engine
   *  can run the win check locally; the client gets the same manifest
   *  from the server-authoritative start response. */
  manifest?: string[] | null;
  /** Dealer partner-bias (T-0245). Frozen onto `GameState.manifestPartnerBias`
   *  so the dealer's weighting matches between client + server replay. */
  manifestPartnerBias?: number | null;
  /** Daily bonus ids (T-0383). */
  bonus?: string[] | null;
  /** Endless lifetime collection (T-0457). Feeds the novelty dealer and,
   *  like the client, the starter pool. */
  lifetimeKnown?: string[];
  /** A head start (T-0723), already checked against `loadBestLevel`. */
  startLevel?: number;
}): GameState {
  const lifetime = opts.mode === "endless" ? opts.lifetimeKnown ?? [] : [];
  const midSet = new Set(opts.bundle.mid);
  const { state } = newGame(opts.theme, opts.bundle, {
    mode: opts.mode as Mode,
    daily: opts.dailyKey,
    size: 6,
    seed: opts.seed,
    manifest: opts.manifest ?? null,
    manifestPartnerBias: opts.manifestPartnerBias ?? null,
    bonus: opts.bonus ?? null,
    lifetimeKnown: lifetime,
    starterPool: lifetime.length > 0 ? lifetime.filter((id) => midSet.has(id)) : undefined,
    startLevel: opts.mode === "endless" ? opts.startLevel : undefined,
  });
  return state;
}

/** The best endless level a signed-in player has reached in `theme`
 *  (T-0723), from their finished games; 1 with none. Head starts are
 *  offered up to it, and /runs/start refuses any beyond it. */
export async function loadBestLevel(userId: string, theme: string): Promise<number> {
  const rows = await getDb()
    .select({ result: schema.progress.result })
    .from(schema.progress)
    .where(and(eq(schema.progress.userId, userId), eq(schema.progress.kind, "combine"), eq(schema.progress.ref, theme)));
  let best = 1;
  for (const r of rows) {
    const level = r.result && typeof r.result === "object" ? endlessLevelOf(r.result as CombineRunResult) : null;
    if (level != null && level > best) best = level;
  }
  return best;
}

/** A signed-in player's endless collection, as item ids (T-0457).
 *  Anonymous players have no collection, so they get an empty list. */
export async function loadLifetimeKnown(userId: string | null): Promise<string[]> {
  if (!userId) return [];
  const rows = await getDb()
    .select({ itemId: schema.combineDiscoveries.itemId })
    .from(schema.combineDiscoveries)
    .where(
      and(
        eq(schema.combineDiscoveries.userId, userId),
        eq(schema.combineDiscoveries.scope, "endless"),
      ),
    );
  return rows.map((r) => r.itemId);
}

export interface ReplayResult {
  state: GameState;
  events: Event[];
  appliedCount: number;
}

/** Replay a batch of actions against a stored state. Returns the new
 *  state and the events each action produced. Throws on an action that
 *  the reducer couldn't apply (over state hit before the batch ran out,
 *  or a debug action from a non-admin — see `validateAction`). */
export function replayActions(
  state: GameState,
  bundle: ThemeBundle,
  actions: Action[],
  opts: { allowDebug?: boolean } = {},
): ReplayResult {
  let cur = state;
  const events: Event[] = [];
  for (let i = 0; i < actions.length; i++) {
    const action = actions[i];
    // Debug actions are gated on the request's admin flag, not on the
    // stored run — a player can't flip to debug mid-run by posting one.
    if (action.type.startsWith("debug-") && !opts.allowDebug) {
      throw new ReplayError(`debug action rejected: ${action.type}`, i);
    }
    const result = reduce(cur, bundle, action);
    cur = result.state;
    for (const e of result.events) events.push(e);
    // If the engine terminated the run, drop any trailing actions —
    // a client that keeps posting after `over` is confused or hostile.
    if (cur.over && action.type !== "finish") {
      return { state: cur, events, appliedCount: i + 1 };
    }
  }
  return { state: cur, events, appliedCount: actions.length };
}

export class ReplayError extends Error {
  constructor(message: string, public readonly atIndex: number) {
    super(message);
    this.name = "ReplayError";
  }
}

/** Shallow-validate an action parsed off the wire. Doesn't check the
 *  action is *legal* against a state — the reducer handles that by
 *  returning an unchanged state — only that the shape is one the
 *  reducer knows about. Prevents rubbish like `{ type: "DROP TABLE" }`
 *  from reaching the switch at all. */
export function validateActionShape(a: unknown): a is Action {
  if (!a || typeof a !== "object") return false;
  const t = (a as { type?: unknown }).type;
  if (typeof t !== "string") return false;
  const known: ReadonlySet<string> = new Set([
    "new-game",
    "place",
    "drop-on",
    "choose",
    "cancel-choice",
    "swap",
    "clear",
    "hint",
    "move",
    "promote",
    "shore",
    "unshore",
    "hold",
    "pluck-hold",
    "pull",
    "wipe-board",
    "pick-reward",
    "redraw-mission",
    "finish",
    "undo",
    "debug-toggle",
    "debug-deal",
    "debug-set-chapter",
    "debug-toggle-over",
  ]);
  return known.has(t);
}
