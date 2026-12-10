import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { getLiveSnapshot } from "@/graph/live";
import { requireAdminApi } from "@/lib/admin";
import { normaliseDailyConfig } from "@/combine/daily-config";
import { buildDay, loadContext, rowsBefore } from "@/combine/daily-schedule-db";
import { poolStats } from "@/combine/manifest-solver";
import { nextDay } from "@/combine/daily-schedule";
import { latestOpenDay } from "@made-of/core/combine/daily-window";
import type { ThemeKey } from "@made-of/core/combine/types";
import { scheduleErrorResponse } from "../_errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Preview what the solver would build for one day from an *unsaved*
 *  config (T-0381: Preview no longer saves).
 *
 *  POST body: `{ themeCode, config, day? }`; `day` defaults to tomorrow
 *  (the first day Regenerate would write). Rotation uses that theme's
 *  scheduled rows before `day`, exactly like the real build. Never
 *  writes. */
export async function POST(req: NextRequest) {
  const guard = await requireAdminApi();
  if (guard) return guard;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const themeCode = typeof body.themeCode === "string" ? body.themeCode.trim() : "";
  const day = typeof body.day === "string" ? body.day : nextDay(latestOpenDay());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    return NextResponse.json({ error: "invalid_day" }, { status: 400 });
  }
  const [theme] = await getDb()
    .select({ code: schema.combineThemes.code })
    .from(schema.combineThemes)
    .where(eq(schema.combineThemes.code, themeCode))
    .limit(1);
  if (!theme) return NextResponse.json({ error: "unknown_theme" }, { status: 400 });

  let config;
  try {
    config = normaliseDailyConfig(body.config) ?? {};
  } catch (err) {
    return NextResponse.json(
      { error: "invalid_daily_config", message: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    );
  }
  if (!config.manifest) {
    return NextResponse.json(
      { error: "no_manifest_config", message: "Enable the find list first." },
      { status: 400 },
    );
  }

  try {
    const { snapshot } = await getLiveSnapshot();
    const ctx = await loadContext(snapshot, themeCode as ThemeKey, config);
    const stats = poolStats(ctx.pool!, ctx.difficulty!);
    const payload = buildDay(ctx, day, await rowsBefore(themeCode, day));
    return NextResponse.json({
      day,
      themeCode,
      manifest: payload.manifest,
      bonus: payload.bonus ?? [],
      pinned: config.manifest.pins ?? [],
      turnsToSolve: payload.meta?.turnsToSolve ?? null,
      sampler: payload.meta?.source ?? null,
      reducedFrom: payload.meta?.reducedFrom ?? null,
      poolSize: ctx.pool!.length,
      poolStats: stats,
      difficultyFresh: ctx.difficultyFresh,
      difficultyStatus: ctx.difficultyStatus,
    });
  } catch (err) {
    const known = scheduleErrorResponse(err);
    if (known) return known;
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "preview_failed", message: msg }, { status: 500 });
  }
}
