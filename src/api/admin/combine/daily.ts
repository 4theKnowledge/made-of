import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { requireAdminFor } from "@/lib/admin-guard";
import { normaliseDailyConfig, type DailyConfig } from "@/combine/daily-config";
import {
  clearActiveDaily,
  getActiveDaily,
  setActiveDaily,
} from "@/combine/daily-config-db";
import { readSchedule } from "@/combine/daily-schedule-db";

/** Return the current daily config + today-forward schedule + list of
 *  available themes for the picker. The schedule is empty when no daily
 *  is configured yet. */
export async function GET(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const db = getDb();
  const themes = await db
    .select({ code: schema.combineThemes.code, label: schema.combineThemes.label })
    .from(schema.combineThemes)
    .orderBy(asc(schema.combineThemes.position), asc(schema.combineThemes.code));

  const active = await getActiveDaily();
  const schedule = active ? await readSchedule(active.themeCode) : [];

  return Response.json({ themes, active, schedule });
}

/** Set (or overwrite) the singleton daily config. Body: `{ themeCode,
 *  config }`, validated by `normaliseDailyConfig`. An empty config is
 *  accepted and means the daily is disabled (no find list). Saving does
 *  not touch the schedule; Regenerate applies it. */
export async function PUT(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const themeCode = typeof body.themeCode === "string" ? body.themeCode.trim() : "";
  if (!themeCode) {
    return Response.json({ error: "theme_required" }, { status: 400 });
  }

  const db = getDb();
  const [theme] = await db
    .select({ code: schema.combineThemes.code })
    .from(schema.combineThemes)
    .where(eq(schema.combineThemes.code, themeCode))
    .limit(1);
  if (!theme) {
    return Response.json({ error: "unknown_theme" }, { status: 400 });
  }

  let config: DailyConfig;
  try {
    config = normaliseDailyConfig(body.config) ?? {};
  } catch (err) {
    return Response.json(
      { error: "invalid_daily_config", message: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    );
  }

  // Optional target filter must name a real combine theme.
  if (config.manifest?.pool) {
    const [pool] = await db
      .select({ code: schema.combineThemes.code })
      .from(schema.combineThemes)
      .where(eq(schema.combineThemes.code, config.manifest.pool))
      .limit(1);
    if (!pool) {
      return Response.json({ error: "unknown_pool", message: `No combine theme "${config.manifest.pool}".` }, { status: 400 });
    }
  }

  await setActiveDaily(themeCode, config);
  return Response.json({ ok: true, active: { themeCode, config } });
}

/** Clear the daily config entirely (disables the daily). */
export async function DELETE(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  await clearActiveDaily();
  return Response.json({ ok: true });
}
