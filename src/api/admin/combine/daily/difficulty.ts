import { getLiveSnapshot } from "@/graph/live";
import { requireAdminFor } from "@/lib/admin-guard";
import { getActiveDaily } from "@/combine/daily-config-db";
import { buildDailyBundle } from "@/combine/daily-schedule-db";
import { warmDifficulty } from "@/combine/difficulty-db";

/** Difficulty-cache status for the active daily theme (T-0380). Starts a
 *  background compute when the cache is missing or stale for the current
 *  KB, so opening the admin page is enough to warm it. The admin UI
 *  polls this while `state === "computing"`. */
export async function GET(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const active = await getActiveDaily();
  if (!active) return Response.json({ status: { state: "missing" }, themeCode: null });
  const { snapshot } = await getLiveSnapshot();
  const bundle = await buildDailyBundle(snapshot, active.themeCode, active.config);
  const status = await warmDifficulty(bundle, active.themeCode);
  return Response.json({ status, themeCode: active.themeCode });
}
