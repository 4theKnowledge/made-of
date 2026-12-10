import { requestRunOwner } from "@/api/combine/request";
import { listActiveRuns } from "@/combine/run-store";
import { runSummary } from "@/combine/run-summary";
import { wantsThinView } from "@/combine/thin-view";

/**
 * List every active Combine run for the current owner. The client
 * calls this on mount to hydrate a local resume UI without having to
 * know which (mode, theme, dailyKey) slots might carry state.
 *
 * `?view=thin` (T-0578, the native app's "continue a run"): one summary
 * per run (slot, score, moves, daily progress, engine), never the seed or
 * the state (D14).
 */
export async function GET(req: Request) {
  // `mint: false` — a GET shouldn't set a cookie on the first visit
  // (that's what POST /start is for). Players who've never written
  // get an empty list, which is the right answer.
  const owner = await requestRunOwner(req);
  if (!owner) {
    return Response.json({ runs: [] });
  }
  const rows = await listActiveRuns(owner);
  if (wantsThinView(req)) {
    return Response.json({ runs: rows.map(runSummary) }, { headers: { "cache-control": "private, no-store" } });
  }
  return Response.json({
    runs: rows.map((r) => ({
      runId: r.id,
      mode: r.mode,
      theme: r.theme,
      dailyKey: r.dailyKey || null,
      seed: r.seed,
      state: r.stateJson,
      eventCount: r.eventCount,
      epoch: r.epoch,
      startedAt: r.startedAt?.toISOString() ?? null,
      updatedAt: r.updatedAt.toISOString(),
    })),
  });
}
