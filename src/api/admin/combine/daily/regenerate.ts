import { getLiveSnapshot } from "@/graph/live";
import { requireAdminFor } from "@/lib/admin-guard";
import { regenerateActiveDaily } from "@/combine/daily-schedule-db";
import { failedDaysJson, scheduleErrorResponse } from "@/api/admin/combine/daily/_errors";

/** Rebuild every day after today with the saved config. Builds first and
 *  swaps in one transaction, so a failure leaves the old schedule intact.
 *  Today's row is never touched (use Reset today). */
export async function POST(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  try {
    const live = await getLiveSnapshot();
    const result = await regenerateActiveDaily(live.snapshot);
    if (!result) {
      return Response.json(
        { error: "no_active_daily", message: "No daily config is set." },
        { status: 400 },
      );
    }
    return Response.json({
      ok: true,
      themeCode: result.themeCode,
      written: result.written.length,
      removed: result.removed,
      failed: failedDaysJson(result.failed),
      difficultyFresh: result.difficultyFresh,
    });
  } catch (err) {
    const known = scheduleErrorResponse(err);
    if (known) return known;
    const msg = err instanceof Error ? err.message : String(err);
    return Response.json({ error: "schedule_failed", message: msg }, { status: 500 });
  }
}
