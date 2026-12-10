import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { openDays } from "@made-of/core/combine/daily-window";
import type { LiveSnapshot } from "./live";
import { bfsOpen, dayNumber, generatePuzzle } from "./link";
import type { Snapshot } from "./snapshot";

/**
 * Link daily schedule for the admin page (T-0480). Days are stored in
 * `daily_puzzles` on first play (T-0470), so a day without a row shows the
 * pair the generator would pick. Admins can pin, re-roll, set or clear
 * days that no player can have opened yet: anything after the last open
 * day. Open days stay put so runs and the leaderboard stay fair.
 */

/** Par bounds for a hand-set pair: the generator aims for 5–7 (4 at worst). */
export const MIN_PAR = 3;
export const MAX_PAR = 12;

export interface ScheduleDay {
  day: string;
  n: number;
  startId: string;
  goalId: string;
  start: string;
  goal: string;
  startSlug: string;
  goalSlug: string;
  par: number;
  /** A stored row exists; otherwise this is the generator's preview. */
  pinned: boolean;
  /** Some player may have it open, or it's in the past: read-only. */
  locked: boolean;
  solved: number;
  gaveUp: number;
}

const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The last day a player anywhere could have open right now. */
export function lastOpenDay(now = new Date()): string {
  return openDays(now).sort().at(-1)!;
}

export function isEditableDay(day: string, now = new Date()): boolean {
  return day > lastOpenDay(now);
}

export async function linkSchedule(
  live: LiveSnapshot,
  from: string,
  count: number,
  now = new Date(),
): Promise<ScheduleDay[]> {
  const db = getDb();
  const to = addDays(from, count - 1);
  const [rows, results] = await Promise.all([
    db
      .select()
      .from(schema.dailyPuzzles)
      .where(and(gte(schema.dailyPuzzles.date, from), lte(schema.dailyPuzzles.date, to))),
    db
      .select({
        day: schema.progress.ref,
        gaveUp: sql<boolean>`coalesce((${schema.progress.result}->>'gaveUp')::boolean, false)`,
        n: sql<number>`count(*)::int`,
      })
      .from(schema.progress)
      .where(
        and(
          eq(schema.progress.kind, "link"),
          inArray(
            schema.progress.ref,
            Array.from({ length: count }, (_, i) => addDays(from, i)),
          ),
        ),
      )
      .groupBy(schema.progress.ref, sql`2`),
  ]);
  const stored = new Map(rows.map((r) => [r.date, r]));
  const node = (id: string) => live.snapshot.nodes.get(id);
  return Array.from({ length: count }, (_, i) => {
    const day = addDays(from, i);
    const row = stored.get(day);
    const usable = row && node(row.startItemId) && node(row.goalItemId);
    const pick = usable
      ? { startId: row.startItemId, goalId: row.goalItemId, par: row.par }
      : generatePuzzle(live.snapshot, live.closed, day);
    const s = node(pick.startId);
    const g = node(pick.goalId);
    const tally = (gave: boolean) =>
      results.find((r) => r.day === day && Boolean(r.gaveUp) === gave)?.n ?? 0;
    return {
      day,
      n: dayNumber(day),
      startId: pick.startId,
      goalId: pick.goalId,
      start: s?.name ?? "?",
      goal: g?.name ?? "?",
      startSlug: s?.slug ?? "",
      goalSlug: g?.slug ?? "",
      par: pick.par,
      pinned: Boolean(usable),
      locked: !isEditableDay(day, now),
      solved: tally(false),
      gaveUp: tally(true),
    };
  });
}

export type PairCheck =
  | { ok: true; startId: string; goalId: string; par: number }
  | { ok: false; error: "unknown_item" | "same_item" | "hub_item" | "unreachable" | "par_out_of_range"; par?: number };

/** Can these two items make a daily? Accepts slugs or ids. */
export function checkPair(snap: Snapshot, closed: Set<string>, start: string, goal: string): PairCheck {
  const find = (k: string) => snap.nodes.get(k) ?? snap.bySlug.get(k.trim().toLowerCase());
  const a = find(start);
  const b = find(goal);
  if (!a || !b) return { ok: false, error: "unknown_item" };
  if (a.id === b.id) return { ok: false, error: "same_item" };
  // The generator never uses hubs (they'd short-cut every route).
  if (closed.has(a.id) || closed.has(b.id)) return { ok: false, error: "hub_item" };
  const par = bfsOpen(snap, a.id, closed).get(b.id);
  if (par == null) return { ok: false, error: "unreachable" };
  if (par < MIN_PAR || par > MAX_PAR) return { ok: false, error: "par_out_of_range", par };
  return { ok: true, startId: a.id, goalId: b.id, par };
}

/** Another generated pair for a day: the `attempt`th re-roll. */
export function rerollPair(live: LiveSnapshot, day: string, attempt: number) {
  return generatePuzzle(live.snapshot, live.closed, day, `${day}#${attempt}`);
}

/** Store a pair for a day (replacing any row). Returns false when the pair
 *  is already used on another day (the pair index is unique). */
export async function pinDay(
  day: string,
  pair: { startId: string; goalId: string; par: number },
): Promise<boolean> {
  const db = getDb();
  const clash = await db
    .select({ date: schema.dailyPuzzles.date })
    .from(schema.dailyPuzzles)
    .where(
      and(
        eq(schema.dailyPuzzles.startItemId, pair.startId),
        eq(schema.dailyPuzzles.goalItemId, pair.goalId),
      ),
    )
    .limit(1);
  if (clash[0] && clash[0].date !== day) return false;
  await db
    .insert(schema.dailyPuzzles)
    .values({ date: day, startItemId: pair.startId, goalItemId: pair.goalId, par: pair.par, difficulty: pair.par })
    .onConflictDoUpdate({
      target: schema.dailyPuzzles.date,
      set: { startItemId: pair.startId, goalItemId: pair.goalId, par: pair.par, difficulty: pair.par },
    });
  return true;
}

export async function clearDay(day: string): Promise<void> {
  await getDb().delete(schema.dailyPuzzles).where(eq(schema.dailyPuzzles.date, day));
}
