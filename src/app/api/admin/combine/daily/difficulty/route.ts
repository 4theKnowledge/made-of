import { NextResponse } from "next/server";
import { getLiveSnapshot } from "@/graph/live";
import { requireAdminApi } from "@/lib/admin";
import { getActiveDaily } from "@/combine/daily-config-db";
import { buildDailyBundle } from "@/combine/daily-schedule-db";
import { warmDifficulty } from "@/combine/difficulty-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Difficulty-cache status for the active daily theme (T-0380). Starts a
 *  background compute when the cache is missing or stale for the current
 *  KB, so opening the admin page is enough to warm it. The admin UI
 *  polls this while `state === "computing"`. */
export async function GET() {
  const guard = await requireAdminApi();
  if (guard) return guard;
  const active = await getActiveDaily();
  if (!active) return NextResponse.json({ status: { state: "missing" }, themeCode: null });
  const { snapshot } = await getLiveSnapshot();
  const bundle = await buildDailyBundle(snapshot, active.themeCode, active.config);
  const status = await warmDifficulty(bundle, active.themeCode);
  return NextResponse.json({ status, themeCode: active.themeCode });
}
