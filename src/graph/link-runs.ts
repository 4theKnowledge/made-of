import { and, eq, isNull, sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import type { LiveSnapshot } from "./live";
import { checkLinkPath, scoreLinkFinish } from "./link";
import { dailyPuzzleFor } from "./link-puzzle";

/**
 * Server-side Link daily results (T-0471).
 *
 * For a signed-in player the move, hint and give-up routes keep a tally in
 * `link_runs`; the finish route checks the final path and writes one
 * `progress` row (kind 'link', ref = day). The first result for a day wins,
 * so giving up and then replaying the revealed path can't replace it.
 *
 * Scores come from that tally only, never from the route the client sends
 * (T-0508). Guests can still see the way after giving up, so a submitted
 * route proves nothing about how it was found: see `scoreLinkFinish`.
 */

export interface LinkResult {
  day: string;
  /** Moves made, undone ones included. */
  moves: number;
  par: number;
  hints: number;
  gaveUp: boolean;
  /**
   * On the leaderboard: solved, and every move of the route was tallied by
   * the server (T-0508). False for give-ups and for solves played partly
   * signed out, which still count as solved for history and the streak.
   */
  ranked: boolean;
  /** First counted action to finish (or give up). */
  durationMs: number;
}

const resultId = (userId: string, day: string) => `link:${userId}:${day}`;

/** Count one move (or hint) toward the player's run, unless it's over. */
async function tally(userId: string, day: string, field: "moves" | "hints"): Promise<void> {
  const r = schema.linkRuns;
  const col = field === "moves" ? r.moves : r.hints;
  await getDb()
    .insert(r)
    .values({ userId, day, [field]: 1 })
    .onConflictDoUpdate({
      target: [r.userId, r.day],
      set: { [field]: sql`${col} + 1` },
      setWhere: and(isNull(r.finishedAt), isNull(r.gaveUpAt)),
    });
}

export const tallyMove = (userId: string, day: string) => tally(userId, day, "moves");
export const tallyHint = (userId: string, day: string) => tally(userId, day, "hints");

export async function linkResult(userId: string, day: string): Promise<LinkResult | null> {
  const [row] = await getDb()
    .select({ result: schema.progress.result })
    .from(schema.progress)
    .where(eq(schema.progress.id, resultId(userId, day)))
    .limit(1);
  const r = row?.result as (Omit<LinkResult, "ranked"> & { ranked?: boolean }) | undefined;
  if (!r) return null;
  // Rows stored before T-0508 have no `ranked`: every solve then was ranked.
  return { ...r, ranked: r.ranked ?? !r.gaveUp };
}

async function store(userId: string, result: LinkResult): Promise<LinkResult> {
  await getDb()
    .insert(schema.progress)
    .values({
      id: resultId(userId, result.day),
      userId,
      kind: "link",
      ref: result.day,
      result,
    })
    .onConflictDoNothing();
  return (await linkResult(userId, result.day)) ?? result;
}

async function runRow(userId: string, day: string) {
  const db = getDb();
  await db.insert(schema.linkRuns).values({ userId, day }).onConflictDoNothing();
  const [row] = await db
    .select()
    .from(schema.linkRuns)
    .where(and(eq(schema.linkRuns.userId, userId), eq(schema.linkRuns.day, day)))
    .limit(1);
  return row;
}

/** Give up: record the day as played-and-gave-up before the path is shown. */
export async function recordGiveUp(
  userId: string,
  day: string,
  par: number,
): Promise<LinkResult> {
  const now = new Date();
  const db = getDb();
  const run = await runRow(userId, day);
  await db
    .update(schema.linkRuns)
    .set({ gaveUpAt: now })
    .where(
      and(
        eq(schema.linkRuns.userId, userId),
        eq(schema.linkRuns.day, day),
        isNull(schema.linkRuns.gaveUpAt),
        isNull(schema.linkRuns.finishedAt),
      ),
    );
  return store(userId, {
    day,
    moves: run.moves,
    par,
    hints: run.hints,
    gaveUp: true,
    ranked: false,
    durationMs: Math.max(0, now.getTime() - run.startedAt.getTime()),
  });
}

export type FinishOutcome =
  | { ok: true; result: LinkResult }
  | { ok: false; error: "bad_path" };

/**
 * Finish a daily: the client sends its final route as item codes. The
 * route must be a legal solution, but it only proves the player got there:
 * moves and hints come from the server's tally, and the result is ranked
 * only when the tally covers the whole route (T-0508, `scoreLinkFinish`).
 * A guest who solved and then signed in, or anyone finishing a route they
 * didn't play through /api/link/move, gets an unranked solve: kept for
 * history and the streak, left off the leaderboard.
 */
export async function finishRun(
  live: LiveSnapshot,
  userId: string,
  day: string,
  pathCodes: string[],
): Promise<FinishOutcome> {
  const existing = await linkResult(userId, day);
  if (existing) return { ok: true, result: existing };

  const puzzle = await dailyPuzzleFor(live, day);
  const ids: string[] = [];
  for (const code of pathCodes) {
    const node = live.nodeByCode(code);
    if (!node) return { ok: false, error: "bad_path" };
    ids.push(node.id);
  }
  const routeMoves = checkLinkPath(live.snapshot, live.closed, puzzle.startId, puzzle.goalId, ids);
  if (routeMoves === null) return { ok: false, error: "bad_path" };

  const now = new Date();
  const run = await runRow(userId, day);
  if (run.gaveUpAt) {
    // Gave up first: recordGiveUp already stored the result.
    return { ok: true, result: (await linkResult(userId, day))! };
  }
  await getDb()
    .update(schema.linkRuns)
    .set({ finishedAt: now })
    .where(and(eq(schema.linkRuns.userId, userId), eq(schema.linkRuns.day, day)));
  const score = scoreLinkFinish(run, routeMoves);
  const result = await store(userId, {
    day,
    moves: score.moves,
    par: puzzle.par,
    hints: score.hints,
    gaveUp: false,
    ranked: score.ranked,
    durationMs: Math.max(0, now.getTime() - run.startedAt.getTime()),
  });
  return { ok: true, result };
}
