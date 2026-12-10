import { NextResponse, type NextRequest } from "next/server";
import { getLiveSnapshot } from "@/graph/live";
import { requireAdminApi } from "@/lib/admin";
import {
  applyTodaySideEffects,
  buildDay,
  getDailyPayload,
  loadActiveContext,
  rowsBefore,
  writeDay,
} from "@/combine/daily-schedule-db";
import { makePayload } from "@/combine/daily-schedule";
import { isReachable } from "@/combine/manifest-solver";
import { MAX_MANIFEST_BONUS_SIZE } from "@/combine/daily-config";
import { isClosedDay, isOpenDay } from "@made-of/core/combine/daily-window";
import { getSession } from "@/lib/session";
import { scheduleErrorResponse } from "../_errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function stringList(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of v) {
    if (typeof x === "string" && x && !seen.has(x)) {
      seen.add(x);
      out.push(x);
    }
  }
  return out;
}

/** Per-day edit of one scheduled daily (today or later).
 *
 *  Body (one of):
 *   - `{ explicitManifest: string[], explicitBonus?: string[] }`: a
 *     hand-curated core (and optional bonus) that bypasses the solver.
 *     Every id must be reachable in the daily bundle. An empty core is
 *     allowed and means "no daily that day" (T-0331).
 *   - `{ extraPins?: string[], rerollSalt?: number }`: rerun the solver
 *     for this day with extra pins and/or a reroll salt. The salt only
 *     changes which items are sampled; verification always uses the
 *     player's real seed for the day (T-0381).
 *
 *  For today only, `restartInProgress` / `wipeResults` apply the same
 *  optional side effects as Reset today (see `applyTodaySideEffects`).
 *  Without them, players already mid-run keep the list they started with.
 *
 *  `dryRun: true` builds and returns the payload without writing it, so
 *  the editor can show a rerolled draft that only persists on Save (the
 *  same salt rebuilds the same list).
 *
 *  Rotation uses scheduled rows strictly before `day`, same as the
 *  schedule build. The row's seed is preserved. */
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ day: string }> },
) {
  const guard = await requireAdminApi();
  if (guard) return guard;

  const { day } = await params;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    return NextResponse.json({ error: "invalid_day" }, { status: 400 });
  }
  if (isClosedDay(day)) {
    return NextResponse.json(
      { error: "day_not_editable", message: "Past days are immutable: the day has ended in every time zone." },
      { status: 400 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const explicitManifest = stringList(body.explicitManifest);
  const explicitBonus = stringList(body.explicitBonus) ?? [];
  const extraPins = stringList(body.extraPins) ?? [];
  const salt =
    typeof body.rerollSalt === "number" && Number.isFinite(body.rerollSalt)
      ? Math.trunc(body.rerollSalt)
      : null;
  const dryRun = body.dryRun === true;
  // "Today" = open somewhere right now (T-0436): players may be mid-run.
  const isToday = isOpenDay(day);
  const restartInProgress = isToday && body.restartInProgress === true;
  const wipeResults = isToday && body.wipeResults === true;

  try {
    const { snapshot } = await getLiveSnapshot();
    const ctx = await loadActiveContext(snapshot);
    if (!ctx) {
      return NextResponse.json({ error: "no_active_daily", message: "No daily config is set." }, { status: 400 });
    }
    const existing = await getDailyPayload(ctx.themeCode, day);

    let payload;
    if (explicitManifest !== null) {
      const sizeCap = ctx.config.manifest?.size;
      if (sizeCap && explicitManifest.length > sizeCap) {
        return NextResponse.json(
          {
            error: "explicit_manifest_too_large",
            message: `The core list has ${explicitManifest.length} items but the configured size is ${sizeCap}.`,
          },
          { status: 400 },
        );
      }
      if (explicitBonus.length > MAX_MANIFEST_BONUS_SIZE) {
        return NextResponse.json(
          { error: "explicit_bonus_too_large", message: `At most ${MAX_MANIFEST_BONUS_SIZE} bonus items.` },
          { status: 400 },
        );
      }
      const bonus = explicitBonus.filter((id) => !explicitManifest.includes(id));
      const unreachable = [...explicitManifest, ...bonus].filter((id) => !isReachable(id, ctx.bundle));
      if (unreachable.length > 0) {
        return NextResponse.json(
          {
            error: "explicit_manifest_unreachable",
            message: "Some items can't be made in the daily theme.",
            unreachable,
          },
          { status: 400 },
        );
      }
      payload = makePayload({
        day,
        config: ctx.config,
        manifest: explicitManifest,
        bonus: explicitManifest.length ? bonus : [],
        meta: { turnsToSolve: null, source: "explicit" },
        seed: existing?.seed,
      });
    } else {
      const built = buildDay(ctx, day, await rowsBefore(ctx.themeCode, day), { salt, extraPins });
      payload = existing ? { ...built, seed: existing.seed } : built;
    }

    let effects = { restartedRuns: 0, deletedResults: 0 };
    if (!dryRun) {
      await writeDay(ctx.themeCode, day, payload);
      if (isToday) {
        const session = await getSession();
        const actor = (session?.user as { id?: string } | undefined)?.id ?? "unknown";
        effects = await applyTodaySideEffects(ctx.themeCode, day, {
          restartInProgress,
          wipeResults,
          actor,
          verb: "edit-today",
        });
      }
    }
    return NextResponse.json({
      ok: true,
      saved: !dryRun,
      ...effects,
      themeCode: ctx.themeCode,
      day,
      payload,
      turnsToSolve: payload.meta?.turnsToSolve ?? null,
    });
  } catch (err) {
    const known = scheduleErrorResponse(err);
    if (known) return known;
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "edit_failed", message: msg }, { status: 500 });
  }
}
