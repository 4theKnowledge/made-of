import { NextResponse } from "next/server";
import { getLiveSnapshot } from "@/graph/live";
import { requireAdminApi } from "@/lib/admin";
import { getSession } from "@/lib/session";
import { applyTodaySideEffects, resetTodayActiveDaily } from "@/combine/daily-schedule-db";
import { scheduleErrorResponse } from "../_errors";
import { isOpenDay } from "@made-of/core/combine/daily-window";
import { limiters } from "@/api/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Reset today's daily puzzle for the currently active theme.
 *
 *  Rebuilds today's `combine_dailies` row from the saved config. Players
 *  who already started keep the list they started with (server runs
 *  freeze their manifest) unless `restartInProgress` is set, which
 *  invalidates today's active daily runs. `wipeResults` also deletes
 *  today's finished results. Never touches `combine_discoveries`
 *  (collections are lifetime). See `applyTodaySideEffects`.
 *
 *  Body: `{ confirmDay: string, restartInProgress?: boolean, wipeResults?: boolean }`.
 *  `confirmDay` is the admin's local day key and the day that gets reset.
 *  It must be open right now (T-0436): "today" somewhere in the world.
 *
 *  Audit: writes a `[admin-action] reset-today ...` line via `console.warn`
 *  so Railway log aggregation captures the actor + payload. A structured
 *  audit table is a future task.
 */
export async function POST(req: Request) {
  const guard = await requireAdminApi();
  if (guard) return guard;

  // Rate limit: admin-wide bucket. Admins share one key so a double-click
  // or a frantic retry gets throttled; a deliberate second reset in the
  // same minute will still succeed on the next refill.
  const rl = limiters.adminResetDaily.take("admin:reset-today");
  if (!rl.ok) {
    return NextResponse.json(
      { error: "rate_limited", message: "Too many reset attempts. Try again shortly.", retryAfterMs: rl.retryAfterMs },
      { status: 429, headers: { "retry-after": Math.ceil(rl.retryAfterMs / 1000).toString() } },
    );
  }

  let body: { confirmDay?: unknown; wipeResults?: unknown; restartInProgress?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  if (typeof body.confirmDay !== "string" || !isOpenDay(body.confirmDay)) {
    return NextResponse.json(
      { error: "confirm_mismatch", message: "confirmDay must be a daily that is open right now." },
      { status: 400 },
    );
  }
  const today = body.confirmDay;
  const wipeResults = body.wipeResults === true;
  const restartInProgress = body.restartInProgress === true;

  try {
    const live = await getLiveSnapshot();
    const result = await resetTodayActiveDaily(live.snapshot, today);
    if (!result) {
      return NextResponse.json(
        { error: "no_active_daily", message: "No daily config is set." },
        { status: 400 },
      );
    }

    const session = await getSession();
    const actor = (session?.user as { id?: string } | undefined)?.id ?? "unknown";
    const effects = await applyTodaySideEffects(result.themeCode, today, {
      restartInProgress,
      wipeResults,
      actor,
      verb: "reset-today",
    });

    return NextResponse.json({
      ok: true,
      themeCode: result.themeCode,
      day: today,
      payload: result.payload,
      deletedResults: effects.deletedResults,
      restartedRuns: effects.restartedRuns,
    });
  } catch (err) {
    const known = scheduleErrorResponse(err);
    if (known) return known;
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "reset_failed", message: msg }, { status: 500 });
  }
}
