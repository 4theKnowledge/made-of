/**
 * Daily puzzle logic.
 *
 * A puzzle is generated fresh each day from a deterministic seed. We'd
 * normally persist generated puzzles into `daily_puzzles` (phase 5 does
 * that), but we also derive today's puzzle on the fly so the
 * game works before the phase 5 job runs.
 *
 * CLOSED hubs: the 10 busiest non-fundamental items plus every fundamental.
 * This forces routes "the long way round" and matches the prototype exactly
 * (see artifact around line 1500 and line 2016).
 *
 * Server-side moves and hints keep the answer path private. The client only
 * ever learns:
 *   - is this step legal (adjacent, not closed)?
 *   - is this step closer / same / further from the goal (for ▲●▼ squares)?
 *   - optionally: the next hint id, when the user clicks Hint.
 *   - the full shortest path, when the user clicks Give up.
 */

import { dailyNumber } from "@made-of/core/combine/daily-number";
import type { Snapshot } from "./snapshot";
import { shortestPath } from "./snapshot";
import type { Confidence } from "../db/schema";

const FREEPLAY_ALLOWED_CONFIDENCE: ReadonlySet<Confidence> = new Set([
  "established",
  "strong",
]);

export interface Puzzle {
  /** yyyy-mm-dd (UTC). */
  date: string;
  /** Day number since the prototype's launch epoch (2026-10-27). */
  n: number;
  startId: string;
  goalId: string;
  par: number;
}

/**
 * Build the CLOSED set once per snapshot: all fundamental items plus the 10
 * busiest non-fundamentals by neighbour count.
 */
export function buildClosedSet(snap: Snapshot): Set<string> {
  const closed = new Set<string>();
  for (const n of snap.nodes.values()) if (n.tier === "F") closed.add(n.id);
  const byDegree = [...snap.nodes.values()]
    .filter((n) => n.tier !== "F")
    .sort((a, b) => b.neighbours.length - a.neighbours.length)
    .slice(0, 10);
  for (const n of byDegree) closed.add(n.id);
  return closed;
}

/** BFS respecting a closed set. Returns distance map from `from`. */
export function bfsOpen(
  snap: Snapshot,
  from: string,
  closed: Set<string>,
): Map<string, number> {
  const d = new Map<string, number>([[from, 0]]);
  if (!snap.nodes.has(from)) return d;
  const q = [from];
  while (q.length) {
    const x = q.shift()!;
    const node = snap.nodes.get(x)!;
    for (const nb of node.neighbours) {
      if (d.has(nb) || closed.has(nb)) continue;
      d.set(nb, d.get(x)! + 1);
      q.push(nb);
    }
  }
  return d;
}

/** Mulberry32 PRNG, ported from the prototype. */
export function mulberry32(seed: number): () => number {
  return function () {
    let a = seed | 0;
    a = (a + 0x6d2b79f5) | 0;
    seed = a;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a hash, ported from the prototype. */
export function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** yyyy-mm-dd in UTC. */
export function todayKeyUtc(d = new Date()): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Day number since 2026-10-27 (the prototype's day #1). Combine's daily
 *  intro numbers its days the same way (T-0582). */
export function dayNumber(key: string): number {
  return dailyNumber(key);
}

/**
 * Generate a puzzle for a given date. Pure function of the snapshot and date.
 * Mirrors the artifact's makePuzzle: 300 attempts to find a pair 5-7 hops
 * apart; fall back to 4-hop pairs; last-resort fixed pair.
 */
export function generatePuzzle(
  snap: Snapshot,
  closed: Set<string>,
  date: string,
  /** Seed for the pair pick; defaults to the date. Admin re-rolls pass
   *  `${date}#${n}` to draw another pair for the same day (T-0480). */
  seed: string = date,
): Puzzle {
  const pool = [...snap.nodes.values()]
    .filter((n) => !closed.has(n.id))
    .map((n) => n.id);
  const rand = mulberry32(hashStr("madeof:" + seed));
  const picked = tryPairs(snap, closed, pool, rand);
  const n = dayNumber(date);
  if (picked) {
    return { date, n, startId: picked.a, goalId: picked.b, par: picked.par };
  }
  // Fallback to a known pair, resolving slugs through the snapshot.
  const fallbackStart = snap.bySlug.get("sheep")?.id ?? pool[0];
  const fallbackGoal =
    snap.bySlug.get("internet")?.id ?? pool[pool.length - 1];
  const dist = bfsOpen(snap, fallbackStart, closed).get(fallbackGoal) ?? 1;
  return { date, n, startId: fallbackStart, goalId: fallbackGoal, par: dist };
}

function tryPairs(
  snap: Snapshot,
  closed: Set<string>,
  pool: string[],
  rand: () => number,
): { a: string; b: string; par: number } | null {
  for (let t = 0; t < 300; t++) {
    const a = pool[Math.floor(rand() * pool.length)];
    const d = bfsOpen(snap, a, closed);
    let candidates = pool.filter((x) => {
      const dx = d.get(x);
      return dx !== undefined && dx >= 5 && dx <= 7;
    });
    if (candidates.length === 0) {
      candidates = pool.filter((x) => d.get(x) === 4);
    }
    if (candidates.length > 0) {
      const b = candidates[Math.floor(rand() * candidates.length)];
      return { a, b, par: d.get(b)! };
    }
  }
  return null;
}

/** Return every legal next step from `fromId` (adjacent, not closed). */
export function legalMovesFrom(
  snap: Snapshot,
  closed: Set<string>,
  fromId: string,
): string[] {
  const node = snap.nodes.get(fromId);
  if (!node) return [];
  return node.neighbours.filter((n) => !closed.has(n));
}

/** True if `nextId` is a valid step from `fromId`. */
export function isLegalMove(
  snap: Snapshot,
  closed: Set<string>,
  fromId: string,
  nextId: string,
): boolean {
  if (closed.has(nextId)) return false;
  const node = snap.nodes.get(fromId);
  if (!node) return false;
  return node.neighbours.includes(nextId);
}

/**
 * Check a finished Link path (T-0471): it starts at the start, ends at the
 * goal, and every step is a direct link to an open item, under the same
 * `linkClosed` rule the move route uses. Returns the number of
 * moves, or null if the path isn't a real solution. Revisiting items is
 * allowed: the path is the player's final route, after any undos.
 */
export function checkLinkPath(
  snap: Snapshot,
  closed: Set<string>,
  startId: string,
  goalId: string,
  path: string[],
): number | null {
  if (path.length < 2 || path[0] !== startId || path[path.length - 1] !== goalId) {
    return null;
  }
  const open = linkClosed(closed, startId, goalId);
  for (let i = 1; i < path.length; i++) {
    if (!isLegalMove(snap, open, path[i - 1], path[i])) return null;
  }
  return path.length - 1;
}

/**
 * Score a finished daily from the server's own tally (T-0508).
 *
 * `tally` is what POST /api/link/move and /api/link/hint counted for this
 * player and day while they were signed in; `routeMoves` is the length of
 * the checked final route. The route is only proof the player got there:
 * it never sets the score.
 *
 * - Ranked: the server counted at least as many moves as the route takes,
 *   so every step of it was played through /api/link/move. Moves and hints
 *   are the tally's (undone moves included).
 * - Unranked: fewer counted moves than the route, so part of it was walked
 *   where the server couldn't count it (signed out, before signing in) or
 *   was never played at all (a path learned from "Show me the way" while
 *   signed out). It's banked as solved for history and the streak, but it
 *   never reaches the leaderboard. Moves are at least the route, so the
 *   stored figure is never better than what the player could have done.
 */
export function scoreLinkFinish(
  tally: { moves: number; hints: number },
  routeMoves: number,
): { moves: number; hints: number; ranked: boolean } {
  return {
    moves: Math.max(tally.moves, routeMoves),
    hints: tally.hints,
    ranked: tally.moves >= routeMoves,
  };
}

/**
 * Pick the next hint toward the goal: the adjacent open neighbour of `fromId`
 * whose distance to the goal is one less than fromId's. Alphabetical to make
 * the choice deterministic.
 */
export function nextHint(
  snap: Snapshot,
  closed: Set<string>,
  fromId: string,
  goalId: string,
): string | null {
  const distToGoal = bfsOpen(snap, goalId, closed);
  const dFrom = distToGoal.get(fromId);
  if (dFrom === undefined || dFrom === 0) return null;
  const node = snap.nodes.get(fromId);
  if (!node) return null;
  const candidates = node.neighbours
    .filter((n) => !closed.has(n) && distToGoal.get(n) === dFrom - 1)
    .sort();
  return candidates[0] ?? null;
}

/**
 * One shortest path respecting CLOSED, used only when the player gives up.
 * Delegates to the plain shortestPath (which already accepts a closed set).
 */
export function shortestPathClosed(
  snap: Snapshot,
  closed: Set<string>,
  from: string,
  to: string,
) {
  return shortestPath(snap, from, to, closed);
}

/**
 * BFS that only traverses edges whose confidence is in `allowed`. Walks both
 * `up` and `down` adjacency to match the game's neighbour semantics.
 */
export function bfsOpenFiltered(
  snap: Snapshot,
  from: string,
  closed: Set<string>,
  allowed: ReadonlySet<Confidence>,
): Map<string, number> {
  const d = new Map<string, number>([[from, 0]]);
  if (!snap.nodes.has(from)) return d;
  const q = [from];
  while (q.length) {
    const x = q.shift()!;
    const node = snap.nodes.get(x)!;
    const seen = new Set<string>();
    for (const e of node.up) {
      if (!allowed.has(e.confidence)) continue;
      seen.add(e.id);
    }
    for (const e of node.down) {
      if (!allowed.has(e.confidence)) continue;
      seen.add(e.id);
    }
    for (const nb of seen) {
      if (d.has(nb) || closed.has(nb)) continue;
      d.set(nb, d.get(x)! + 1);
      q.push(nb);
    }
  }
  return d;
}

/**
 * The one closed-hub rule every Link route plays by (T-0556): every closed
 * hub blocks every step, except the puzzle's own two ends. A generated daily
 * never puts a hub at either end and free play refuses one
 * (`freeplayPair`), so in practice this is the CLOSED set as it stands; the
 * ends are opened only so an admin-set daily on a hub still plays. Par,
 * moves, the closer/further delta, hints, "show the way" and the finish
 * check all use this, so par is always the length of the route the hints
 * walk and the give-up shows.
 */
export function linkClosed(
  closed: Set<string>,
  startId: string,
  goalId: string,
): Set<string> {
  if (!closed.has(startId) && !closed.has(goalId)) return closed;
  const rule = new Set(closed);
  rule.delete(startId);
  rule.delete(goalId);
  return rule;
}

export type FreeplayPairError = "not_found" | "same_item" | "closed_hub" | "no_path";

/**
 * Check a free-play pair and work out its par (T-0501, T-0556).
 *
 * - Neither end may be a closed hub: normal play can never stand on one, so
 *   free play can't start or finish there either (`closed_hub`).
 * - Some route must use only established/strong links, so a pair isn't held
 *   together by a debated claim alone (`no_path`).
 * - Par is the daily's: the shortest route over every link, hubs closed.
 *   It's what the hints walk and "show the way" shows, so a player who
 *   follows them always lands on par.
 */
export function freeplayPair(
  snap: Snapshot,
  closed: Set<string>,
  startId: string,
  goalId: string,
): { ok: true; par: number } | { ok: false; error: FreeplayPairError } {
  if (!snap.nodes.has(startId) || !snap.nodes.has(goalId)) {
    return { ok: false, error: "not_found" };
  }
  if (startId === goalId) return { ok: false, error: "same_item" };
  if (closed.has(startId) || closed.has(goalId)) return { ok: false, error: "closed_hub" };
  if (!bfsOpenFiltered(snap, startId, closed, FREEPLAY_ALLOWED_CONFIDENCE).has(goalId)) {
    return { ok: false, error: "no_path" };
  }
  const par = bfsOpen(snap, startId, closed).get(goalId);
  return par === undefined ? { ok: false, error: "no_path" } : { ok: true, par };
}

/** `freeplayPair`'s par, or null when the pair can't be played. */
export function freeplayPar(
  snap: Snapshot,
  startId: string,
  goalId: string,
  closed: Set<string>,
): number | null {
  const check = freeplayPair(snap, closed, startId, goalId);
  return check.ok ? check.par : null;
}
