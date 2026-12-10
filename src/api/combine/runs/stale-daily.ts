import { requestRunOwner } from "@/api/combine/request";
import { getLatestStaleDailyRun } from "@/combine/run-store";
import { resolveClientDay } from "@made-of/core/combine/daily-window";
import type { GameState } from "@/combine/engine";

/**
 * Returns the most-recent active daily run whose `dailyKey` is strictly
 * before the player's local today (`?today=YYYY-MM-DD`, checked to be
 * open; T-0436), if one exists. Powers the "recover yesterday's abandoned
 * daily" prompt (T-0333) that fires on mount — the player then chooses
 * Save (POST /finalize-stale {action:"save"}) or Discard
 * (POST /finalize-stale {action:"discard"}).
 *
 * Anon runs don't get prompted — there's no progress-row destination
 * without a user_id. For anon owners we return `{run: null}` so the
 * client's one-shot check is a cheap no-op.
 *
 * Returns the stored-state totals (score, moves, manifestFound,
 * manifestSize, dailyKey) so the client can render the prompt without
 * a second fetch. Full state isn't sent — this is a prompt, not a
 * resume (resume is the deferred third-option from the planning notes).
 */
export async function GET(req: Request) {
  const owner = await requestRunOwner(req);
  if (!owner || owner.kind !== "user") {
    return Response.json({ run: null });
  }
  const row = await getLatestStaleDailyRun(
    owner,
    resolveClientDay(new URL(req.url).searchParams.get("today")),
  );
  if (!row) {
    return Response.json({ run: null });
  }
  const stored = row.stateJson as unknown as GameState;
  return Response.json({
    run: {
      runId: row.id,
      dailyKey: row.dailyKey,
      theme: row.theme,
      score: stored?.score ?? 0,
      moves: stored?.moves ?? 0,
      made: stored?.made ?? 0,
      manifestFound: stored?.manifestFound?.length ?? 0,
      manifestSize: stored?.manifest?.length ?? 0,
    },
  });
}
