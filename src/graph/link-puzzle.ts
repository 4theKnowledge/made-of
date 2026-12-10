import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import type { LiveSnapshot } from "./live";
import { dayNumber, freeplayPair, generatePuzzle } from "./link";
import { isValidCode } from "./codes";
import { isOpenDay } from "@made-of/core/combine/daily-window";
import { utcDayKey } from "@made-of/core/combine/daily-window";

/**
 * Puzzle reference as sent by the client. Either a date (daily, default) or
 * a {start, goal} pair of item codes (free play). The server resolves this to
 * concrete item ids, never trusting the client's view of the puzzle beyond
 * these inputs.
 */
export interface PuzzleRefBody {
  date?: string;
  free?: { start: string; goal: string };
}

export interface ResolvedPuzzle {
  startId: string;
  goalId: string;
  par: number;
}

export type ResolveError =
  | { ok: false; status: 400; error: "bad_request" }
  | { ok: false; status: 400; error: "closed_day" }
  | { ok: false; status: 400; error: "closed_hub" }
  | { ok: false; status: 404; error: "no_puzzle" }
  | { ok: false; status: 422; error: "no_path" };

export type ResolveResult =
  | ({ ok: true; day: string | null } & ResolvedPuzzle)
  | ResolveError;

/**
 * Which daily a request may touch (T-0470, T-0452). Like Combine, each
 * player's daily runs from their local midnight, so the server accepts any
 * day that is "today" somewhere right now and nothing else. Without this a
 * client could ask for a future day's hint or solution. No date means the
 * UTC day, for old clients.
 */
export function linkDayFor(
  raw: unknown,
  now: Date = new Date(),
): { ok: true; day: string } | { ok: false } {
  if (raw === undefined || raw === null) return { ok: true, day: utcDayKey(now) };
  if (typeof raw === "string" && isOpenDay(raw, now)) return { ok: true, day: raw };
  return { ok: false };
}

/**
 * The daily for an (already checked) day. The first request for a day
 * saves the generated pair to `daily_puzzles`, so the puzzle stays the same
 * all day even if KB edits would change what `generatePuzzle` picks
 * (T-0470); admins can also write a row to override a day. A saved pair
 * whose items are no longer live falls back to the generated one.
 */
export async function dailyPuzzleFor(
  live: LiveSnapshot,
  day: string,
): Promise<{ date: string; n: number; startId: string; goalId: string; par: number }> {
  const db = getDb();
  const read = async () =>
    (
      await db
        .select()
        .from(schema.dailyPuzzles)
        .where(eq(schema.dailyPuzzles.date, day))
        .limit(1)
    )[0];
  const usable = (r: { startItemId: string; goalItemId: string } | undefined) =>
    r && live.snapshot.nodes.has(r.startItemId) && live.snapshot.nodes.has(r.goalItemId);

  let row = await read();
  if (!row) {
    const gen = generatePuzzle(live.snapshot, live.closed, day);
    // Two first requests may race, and the pair index rejects a pair
    // already used on another day: either way, keep whatever got stored.
    await db
      .insert(schema.dailyPuzzles)
      .values({
        date: day,
        startItemId: gen.startId,
        goalItemId: gen.goalId,
        par: gen.par,
        difficulty: gen.par,
      })
      .onConflictDoNothing();
    row = await read();
    if (!usable(row)) return gen;
  }
  if (!usable(row)) return generatePuzzle(live.snapshot, live.closed, day);
  return {
    date: day,
    n: dayNumber(day),
    startId: row!.startItemId,
    goalId: row!.goalItemId,
    par: row!.par,
  };
}

/**
 * Resolve a puzzle ref from a request body into a concrete {startId, goalId}.
 *
 * Daily mode: look up today's row in `daily_puzzles`, or generate on the fly
 * (same behaviour as the home page).
 *
 * Free play: validate both codes, refuse a closed hub at either end (400
 * closed_hub), then check a path exists using the established/strong
 * confidence filter. Reject unsolvable pairs with 422.
 * The answer path is never returned — only its length (par).
 */
export async function resolvePuzzle(
  live: LiveSnapshot,
  body: PuzzleRefBody | null | undefined,
): Promise<ResolveResult> {
  if (body?.free) {
    const { start, goal } = body.free;
    if (!isValidCode(start) || !isValidCode(goal)) {
      return { ok: false, status: 400, error: "bad_request" };
    }
    const startNode = live.nodeByCode(start);
    const goalNode = live.nodeByCode(goal);
    if (!startNode || !goalNode) {
      return { ok: false, status: 404, error: "no_puzzle" };
    }
    // The same check /api/link/freeplay/start makes, so a client can't skip
    // it by sending a hub pair straight to the move or hint route.
    const check = freeplayPair(live.snapshot, live.closed, startNode.id, goalNode.id);
    if (!check.ok) {
      return check.error === "closed_hub"
        ? { ok: false, status: 400, error: "closed_hub" }
        : { ok: false, status: 422, error: "no_path" };
    }
    return { ok: true, day: null, startId: startNode.id, goalId: goalNode.id, par: check.par };
  }

  const day = linkDayFor(body?.date);
  if (!day.ok) return { ok: false, status: 400, error: "closed_day" };
  const p = await dailyPuzzleFor(live, day.day);
  return { ok: true, day: day.day, startId: p.startId, goalId: p.goalId, par: p.par };
}
