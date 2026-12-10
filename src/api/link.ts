/**
 * The Link API (/api/link/*) as plain web handlers: Request in, Response
 * out. The Next route files under src/app/api/link and apps/server both
 * serve these (runbook Phase 2c, T-0548), so statuses, bodies, rate limits
 * and session handling are the same wherever a request lands. Sessions come
 * from the request's own headers (src/lib/request-session.ts), never from
 * Next's request context.
 *
 * Hard rule: daily answers stay on the server. Moves and hints are checked
 * here; only the closer/same/further delta and one-step hints leave, and the
 * whole route only after a give-up (which a signed-in daily records first).
 */

import { sql } from "drizzle-orm";
import { isDayKey } from "@made-of/core/combine/daily-window";
import { getDb } from "@/db/client";
import { isValidCode } from "@/graph/codes";
import {
  bfsOpen,
  freeplayPair,
  isLegalMove,
  linkClosed,
  nextHint,
  shortestPathClosed,
} from "@/graph/link";
import {
  dailyPuzzleFor,
  linkDayFor,
  resolvePuzzle,
  type PuzzleRefBody,
} from "@/graph/link-puzzle";
import { finishRun, linkResult, recordGiveUp, tallyHint, tallyMove } from "@/graph/link-runs";
import { linkDayPuzzles } from "@/graph/link-days";
import { getLiveSnapshot, type LiveSnapshot } from "@/graph/live";
import type { GraphNode } from "@/graph/types";
import { sessionUserId } from "@/lib/request-session";
import { limiters, visitorKey, withRateLimit, type RateLimiter } from "./rate-limit";
import { json, queryOf } from "./respond";

function limited(req: Request, limiter: RateLimiter, handler: () => Promise<Response>) {
  return withRateLimit(req, limiter, visitorKey(req), handler);
}

/** The JSON body, or null when it's missing or malformed. */
async function bodyOf<T>(req: Request): Promise<T | null> {
  return (await req.json().catch(() => null)) as T | null;
}

/** An item as the Link board shows it: opaque code, never the slug. */
export function card(live: LiveSnapshot, node: GraphNode) {
  return {
    code: live.itemCodes.toCode(node.slug),
    name: node.name,
    tier: node.tier,
    kind: node.kind,
    symbol: node.symbol,
  };
}

/** One item's neighbours, flagged closed under the puzzle's rule
 *  (`linkClosed`: hubs are, the puzzle's ends never). */
function neighboursOf(live: LiveSnapshot, node: GraphNode, rule: Set<string>, goalId: string) {
  return node.neighbours.map((nbId) => {
    const nb = live.snapshot.nodes.get(nbId)!;
    return {
      code: live.itemCodes.toCode(nb.slug) ?? "",
      name: nb.name,
      tier: nb.tier,
      kind: nb.kind,
      symbol: nb.symbol,
      closed: rule.has(nbId),
      isGoal: nbId === goalId,
    };
  });
}

/** GET /api/link?day=YYYY-MM-DD: the daily's start, goal and par for an
 *  open day (the caller's local day; omitted means the UTC day). */
export function linkDailyHandler(req: Request): Promise<Response> {
  return limited(req, limiters.daily, async () => {
    const day = linkDayFor(queryOf(req).get("day") ?? undefined);
    if (!day.ok) return json({ error: "closed_day" }, 400);
    const live = await getLiveSnapshot();
    const puzzle = await dailyPuzzleFor(live, day.day);

    const startNode = live.snapshot.nodes.get(puzzle.startId);
    const goalNode = live.snapshot.nodes.get(puzzle.goalId);
    if (!startNode || !goalNode) return json({ error: "no_puzzle" }, 404);

    // Opaque codes everywhere — never the slug, never the answer.
    return json({
      date: puzzle.date,
      number: puzzle.n,
      start: card(live, startNode),
      goal: card(live, goalNode),
      par: puzzle.par,
    });
  });
}

/**
 * POST /api/link/move
 * body: { from, to, date? } | { from, to, free: { start, goal } }
 * returns: { ok, closed?, done?, delta, neighbourhood }
 *
 * The server checks every move. The answer path never leaves — only the
 * closer/same/further delta leaks out (that's what powers the ▲●▼ squares).
 */
export function linkMoveHandler(req: Request): Promise<Response> {
  return limited(req, limiters.dailyMove, async () => {
    const body = await bodyOf<{ from?: string; to?: string } & PuzzleRefBody>(req);
    if (!body?.from || !body?.to) return json({ error: "bad_request" }, 400);
    if (!isValidCode(body.from) || !isValidCode(body.to)) {
      return json({ error: "bad_request" }, 400);
    }

    const live = await getLiveSnapshot();
    const fromNode = live.nodeByCode(body.from);
    const toNode = live.nodeByCode(body.to);
    if (!fromNode || !toNode) return json({ error: "not_found" }, 404);
    const fromId = fromNode.id;
    const toId = toNode.id;

    const puzzle = await resolvePuzzle(live, body);
    if (!puzzle.ok) return json({ error: puzzle.error }, puzzle.status);

    // One closed-hub rule for moves, delta, hints, give-up and par (T-0556).
    const rule = linkClosed(live.closed, puzzle.startId, puzzle.goalId);
    if (rule.has(toId)) {
      return json({
        ok: false,
        reason: "closed",
        name: live.snapshot.nodes.get(toId)?.name ?? toId,
      });
    }
    if (!isLegalMove(live.snapshot, rule, fromId, toId)) {
      return json({ ok: false, reason: "not_adjacent" });
    }

    // Signed-in daily: count the move toward the server's tally (T-0471).
    if (puzzle.day) {
      const uid = await sessionUserId(req.headers);
      if (uid) await tallyMove(uid, puzzle.day);
    }

    const distToGoal = bfsOpen(live.snapshot, puzzle.goalId, rule);
    const dBefore = distToGoal.get(fromId) ?? Infinity;
    const dAfter = distToGoal.get(toId) ?? Infinity;
    const delta = dAfter < dBefore ? "closer" : dAfter === dBefore ? "same" : "further";

    const node = live.snapshot.nodes.get(toId)!;
    return json({
      ok: true,
      done: toId === puzzle.goalId,
      delta,
      arrived: card(live, node),
      neighbours: neighboursOf(live, node, rule, puzzle.goalId),
    });
  });
}

/**
 * POST /api/link/hint
 * body: { from, date? } | { from, free: { start, goal } }
 * returns: { hint: { code, name, recipeLabel } | null }
 */
export function linkHintHandler(req: Request): Promise<Response> {
  return limited(req, limiters.dailyMove, async () => {
    const body = await bodyOf<{ from?: string } & PuzzleRefBody>(req);
    if (!body?.from || !isValidCode(body.from)) return json({ error: "bad_request" }, 400);
    const live = await getLiveSnapshot();
    const fromNode = live.nodeByCode(body.from);
    if (!fromNode) return json({ error: "not_found" }, 404);
    const puzzle = await resolvePuzzle(live, body);
    if (!puzzle.ok) return json({ error: puzzle.error }, puzzle.status);

    const rule = linkClosed(live.closed, puzzle.startId, puzzle.goalId);
    const hintId = nextHint(live.snapshot, rule, fromNode.id, puzzle.goalId);
    if (!hintId) return json({ hint: null });

    // Signed-in daily: hints count toward the result (T-0471).
    if (puzzle.day) {
      const uid = await sessionUserId(req.headers);
      if (uid) await tallyHint(uid, puzzle.day);
    }

    const node = live.snapshot.nodes.get(hintId)!;

    // Recipe-context clause: if the hint target is reached via a *non-primary*
    // recipe of the current item, surface the recipe label so the player can
    // find the chip quickly. Mirrors the prototype (around line 2085).
    let recipeLabel: string | null = null;
    if (fromNode.recipes.length > 1) {
      const primaryId = fromNode.recipes[0]?.id ?? null;
      const inPrimary = fromNode.up.some(
        (e) => e.id === hintId && (e.recipeId === primaryId || e.recipeId === null),
      );
      if (!inPrimary) {
        const inOther = fromNode.up.find(
          (e) => e.id === hintId && e.recipeId && e.recipeId !== primaryId,
        );
        if (inOther) {
          const r = fromNode.recipes.find((r) => r.id === inOther.recipeId);
          if (r?.label) recipeLabel = r.label;
        }
      }
    }

    return json({
      hint: { code: live.itemCodes.toCode(node.slug), name: node.name, recipeLabel },
    });
  });
}

/**
 * POST /api/link/neighbours
 * body: { at, date? } | { at, free: { start, goal } }
 * returns: { arrived, neighbours }
 *
 * Hydrates the Link UI when the user reloads mid-game or undoes.
 */
export function linkNeighboursHandler(req: Request): Promise<Response> {
  return limited(req, limiters.dailyMove, async () => {
    const body = await bodyOf<{ at?: string } & PuzzleRefBody>(req);
    if (!body?.at || !isValidCode(body.at)) return json({ error: "bad_request" }, 400);
    const live = await getLiveSnapshot();
    const node = live.nodeByCode(body.at);
    if (!node) return json({ error: "not_found" }, 404);
    const puzzle = await resolvePuzzle(live, body);
    if (!puzzle.ok) return json({ error: puzzle.error }, puzzle.status);
    return json({
      arrived: card(live, node),
      neighbours: neighboursOf(
        live,
        node,
        linkClosed(live.closed, puzzle.startId, puzzle.goalId),
        puzzle.goalId,
      ),
    });
  });
}

/**
 * POST /api/link/giveup
 * body: { date? } | { free: { start, goal } }
 * returns: { steps: [{ code, name, tier, kind, symbol, edge }, ...] }
 */
export function linkGiveUpHandler(req: Request): Promise<Response> {
  return limited(req, limiters.dailyMove, async () => {
    const body = await bodyOf<PuzzleRefBody>(req);
    const live = await getLiveSnapshot();
    const puzzle = await resolvePuzzle(live, body);
    if (!puzzle.ok) return json({ error: puzzle.error }, puzzle.status);

    // Signed-in daily: record the give-up before revealing the path, so
    // the revealed route can't then be submitted as a result (T-0471).
    if (puzzle.day) {
      const uid = await sessionUserId(req.headers);
      if (uid) await recordGiveUp(uid, puzzle.day, puzzle.par);
    }

    const rule = linkClosed(live.closed, puzzle.startId, puzzle.goalId);
    const path = shortestPathClosed(live.snapshot, rule, puzzle.startId, puzzle.goalId);
    if (!path) return json({ steps: [] });

    const steps = path.map((p) => ({
      ...card(live, live.snapshot.nodes.get(p.id)!),
      edge: p.edge,
    }));
    return json({ steps });
  });
}

/**
 * POST /api/link/freeplay/start
 * body: { start: itemCode, goal: itemCode }
 * returns: { ok, par, start, goal } | { ok: false, error }
 *
 * Validates a free-play pair before the client starts a game. Rejects:
 * - same start and goal (nothing to solve): 422 same_item
 * - either side unknown: 404 not_found
 * - either side a closed hub, which normal play can never stand on:
 *   400 closed_hub (T-0556)
 * - no path exists under the established/strong confidence filter: 422
 *   no_path
 *
 * Par is the daily's (`freeplayPair`): what the hints walk and "show the
 * way" shows, under the same closed-hub rule as every other route.
 *
 * The response contains par and the full item details for both ends, so the
 * client can seed its board without a second round-trip.
 */
export function linkFreeplayStartHandler(req: Request): Promise<Response> {
  return limited(req, limiters.daily, async () => {
    const body = await bodyOf<{ start?: string; goal?: string }>(req);
    if (!body?.start || !body?.goal) return json({ ok: false, error: "bad_request" }, 400);
    if (!isValidCode(body.start) || !isValidCode(body.goal)) {
      return json({ ok: false, error: "bad_request" }, 400);
    }
    const live = await getLiveSnapshot();
    const startNode = live.nodeByCode(body.start);
    const goalNode = live.nodeByCode(body.goal);
    if (!startNode || !goalNode) return json({ ok: false, error: "not_found" }, 404);
    const check = freeplayPair(live.snapshot, live.closed, startNode.id, goalNode.id);
    if (!check.ok) {
      return json({ ok: false, error: check.error }, check.error === "closed_hub" ? 400 : 422);
    }

    return json({
      ok: true,
      par: check.par,
      start: card(live, startNode),
      goal: card(live, goalNode),
    });
  });
}

/**
 * POST /api/link/daily/finish (T-0471)
 * body: { day, path: [code, ...] }  (the final route, start to goal)
 * returns: { result } | { error }
 *
 * Signed-in only. The server re-checks every step, but the path only
 * proves the goal was reached: moves and hints come from the server's own
 * tally, and the solve is ranked only if that tally covers the route
 * (T-0508). Otherwise it's stored unranked (`ranked: false`), so a path
 * seen through a signed-out give-up can't score a clean solve.
 */
export function linkFinishHandler(req: Request): Promise<Response> {
  return limited(req, limiters.dailyMove, async () => {
    const uid = await sessionUserId(req.headers);
    if (!uid) return json({ error: "unauthorized" }, 401);

    const body = await bodyOf<{ day?: unknown; path?: unknown }>(req);
    const day = linkDayFor(body?.day);
    if (!body?.day || !day.ok) return json({ error: "closed_day" }, 400);
    const path = body.path;
    if (
      !Array.isArray(path) ||
      path.length < 2 ||
      path.length > 200 ||
      !path.every((c) => typeof c === "string" && isValidCode(c))
    ) {
      return json({ error: "bad_request" }, 400);
    }

    const live = await getLiveSnapshot();
    const out = await finishRun(live, uid, day.day, path as string[]);
    if (!out.ok) return json({ error: out.error }, 422);
    return json({ result: out.result });
  });
}

/**
 * GET /api/link/daily/status?day=YYYY-MM-DD (T-0471)
 * returns: { result: LinkResult | null }
 *
 * The signed-in player's stored result for a day, so a second device shows
 * the day as played. Signed-out callers always get null. Not rate-limited.
 */
export async function linkStatusHandler(req: Request): Promise<Response> {
  const day = queryOf(req).get("day") ?? "";
  if (!isDayKey(day)) return json({ error: "bad_request" }, 400);
  const uid = await sessionUserId(req.headers);
  if (!uid) return json({ result: null });
  return json({ result: await linkResult(uid, day) });
}

/** A day's ranked Link solves in `progress` (alias `p`): not given up, and
 *  tallied by the server (rows from before T-0508 have no flag and count). */
const rankedSolves = (day: string) => sql`
  p.kind = 'link'
  AND p.ref = ${day}
  AND COALESCE((p.result->>'gaveUp')::boolean, false) = false
  AND COALESCE((p.result->>'ranked')::boolean, true) = true`;

/** The leaderboard's order: moves, then hints, then time, then who finished first. */
const BOARD_ORDER = sql.raw(
  "moves ASC, hints ASC, duration_ms ASC NULLS LAST, p.created_at ASC",
);

interface BoardRow {
  handle: string | null;
  moves: number;
  par: number;
  hints: number;
  duration_ms: number | string | null;
}

/**
 * Daily leaderboard for Link (T-0473). Top 100 solved runs for a day,
 * ranked by moves (undone ones count), then hints, then time, then who
 * finished first. Given-up runs aren't listed, nor unranked solves (moves
 * the server didn't tally, T-0508; rows from before then have no flag and
 * count as ranked). One row per player: the finish route stores only the
 * first result, so there's nothing to pick. Only public handles leave the
 * server. Same shape and caching rules as the Combine route.
 *
 * GET /api/link/daily/leaderboard?day=YYYY-MM-DD
 */
export function linkLeaderboardHandler(req: Request): Promise<Response> {
  return limited(req, limiters.search, async () => {
    const day = queryOf(req).get("day") ?? "";
    if (!isDayKey(day)) return json({ error: "Invalid day" }, 400);
    const res = await getDb().execute<Record<string, unknown> & BoardRow>(sql`
      SELECT u.handle AS handle,
             COALESCE((p.result->>'moves')::int, 0) AS moves,
             COALESCE((p.result->>'par')::int, 0) AS par,
             COALESCE((p.result->>'hints')::int, 0) AS hints,
             (p.result->>'durationMs')::bigint AS duration_ms
      FROM progress p
      INNER JOIN "user" u ON u.id = p.user_id
      WHERE ${rankedSolves(day)}
        AND NOT u.is_anonymous -- public boards need a signed-in account (T-0577)
      ORDER BY ${BOARD_ORDER}
      LIMIT 100
    `);
    const rows = (res as unknown as { rows?: unknown[] }).rows ?? (res as unknown as unknown[]);
    return json({ day, rows: (rows as BoardRow[]).map(boardRow) });
  });
}

/** A leaderboard row as it leaves the server: numbers, and a duration only
 *  when it's plausible (a day or less). */
export function boardRow(r: BoardRow) {
  const ms = r.duration_ms == null ? null : Number(r.duration_ms);
  return {
    handle: r.handle ?? null,
    moves: Number(r.moves) || 0,
    par: Number(r.par) || 0,
    hints: Number(r.hints) || 0,
    durationMs: ms != null && Number.isFinite(ms) && ms <= 24 * 3600_000 ? ms : null,
  };
}

/**
 * GET /api/link/daily?days=YYYY-MM-DD,YYYY-MM-DD (T-0578)
 * returns: { days: { [day]: { number, par, start, goal } } }
 *
 * The dailies for the asked days that are open somewhere right now
 * (default: every open day), so a client can pick the player's local day
 * without a second round trip. Never the path. The web home's Link card
 * renders the same loader (src/graph/link-days.ts). Public and the same
 * for everyone, so it's edge-cached briefly.
 */
export function linkDaysHandler(req: Request): Promise<Response> {
  return limited(req, limiters.daily, async () => {
    const raw = queryOf(req).get("days");
    const asked = raw == null ? undefined : raw.split(",").map((d) => d.trim()).filter(Boolean);
    if (asked && (asked.length > 8 || !asked.every(isDayKey))) return json({ error: "bad_request" }, 400);
    const live = await getLiveSnapshot();
    const days: Record<string, unknown> = {};
    for (const p of await linkDayPuzzles(live, asked)) {
      days[p.day] = { number: p.number, par: p.par, start: card(live, p.start), goal: card(live, p.goal) };
    }
    return json({ days }, 200, { "cache-control": "public, max-age=0, s-maxage=60" });
  });
}

/**
 * GET /api/link/daily/rank?day=YYYY-MM-DD (T-0578, runbook C10)
 * returns: { rank: { position, total } | null }
 *
 * The signed-in player's place among the day's ranked solves, in the
 * leaderboard's order, and how many there are (not capped at the board's
 * 100). The field is the board's players (signed-in accounts) plus the
 * asking player: a guest's silent anonymous account is ranked privately
 * against the public board, never on it (T-0577, runbook 5a), so other
 * anonymous players never count. Null signed out, or when the player has
 * no ranked solve that day.
 */
export function linkRankHandler(req: Request): Promise<Response> {
  return limited(req, limiters.search, async () => {
    const day = queryOf(req).get("day") ?? "";
    if (!isDayKey(day)) return json({ error: "bad_request" }, 400);
    const headers = { "cache-control": "private, no-store" };
    const uid = await sessionUserId(req.headers);
    if (!uid) return json({ rank: null }, 200, headers);
    const res = await getDb().execute<{ user_id: string; position: number | string; total: number | string }>(sql`
      SELECT ranked.position, ranked.total
      FROM (
        SELECT p.user_id,
               ROW_NUMBER() OVER (ORDER BY ${BOARD_ORDER}) AS position,
               COUNT(*) OVER () AS total
        FROM (
          SELECT p.user_id, p.created_at,
                 COALESCE((p.result->>'moves')::int, 0) AS moves,
                 COALESCE((p.result->>'hints')::int, 0) AS hints,
                 (p.result->>'durationMs')::bigint AS duration_ms
          FROM progress p
          INNER JOIN "user" u ON u.id = p.user_id
          WHERE ${rankedSolves(day)}
            -- the board's players, plus the asking player even when
            -- anonymous (ranked privately, T-0577)
            AND (NOT u.is_anonymous OR p.user_id = ${uid})
        ) p
      ) ranked
      WHERE ranked.user_id = ${uid}
      LIMIT 1
    `);
    const rows = ((res as unknown as { rows?: unknown[] }).rows ?? (res as unknown as unknown[])) as Array<{
      position: number | string;
      total: number | string;
    }>;
    const row = rows[0];
    return json(
      { rank: row ? { position: Number(row.position), total: Number(row.total) } : null },
      200,
      headers,
    );
  });
}
