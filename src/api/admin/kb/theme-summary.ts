import { requireAdminFor } from "@/lib/admin-guard";
import { buildThemeBundle } from "@/combine/data";
import { loadAllSeasons } from "@/combine/season";
import { getActiveDaily } from "@/combine/daily-config-db";
import { getLiveSnapshot } from "@/graph/live";
import { auditReachability } from "@/lib/kb-audit/audits";
import { loadAuditInput } from "@/lib/kb-audit/load";

/** GET /api/admin/kb/theme-summary?theme= — one theme as Combine plays it
 *  now (T-0687): the endless bundle's recipe, promote and base counts and
 *  ages, the reachability validator's counts, and whether it is the active
 *  daily theme. Without `theme`, every theme. Read-only. Contract:
 *  KbThemeSummaryResponse. */
export async function GET(req: Request) {
  const guard = await requireAdminFor(req);
  if (guard) return guard;
  const only = new URL(req.url).searchParams.get("theme") || null;

  const [live, seasons, daily, input] = await Promise.all([
    getLiveSnapshot(),
    loadAllSeasons(),
    getActiveDaily(),
    loadAuditInput(),
  ]);
  const themes = input.themes.filter((t) => !only || t.code === only);
  if (only && themes.length === 0) return Response.json({ error: "unknown_theme" }, { status: 404 });

  const out = themes.map((t) => {
    const bundle = buildThemeBundle(live.snapshot, t.code, seasons[t.code] ?? 0, "endless");
    const reach = auditReachability(input, { theme: t.code }).summary.themes as Array<Record<string, number>>;
    const promotes = bundle.recipes.filter((r) => r.all.length === 1).length;
    return {
      theme: t.code,
      label: t.label,
      published: t.isPublished,
      activeDaily: daily?.themeCode === t.code,
      members: input.members.get(t.code)?.size ?? 0,
      recipes: bundle.recipes.length,
      promotes,
      promoteShare: bundle.recipes.length ? Math.round((promotes / bundle.recipes.length) * 1000) / 10 : 0,
      baseIngredients: bundle.base.length,
      ages: bundle.theme.ages.length,
      validator: reach[0] ?? null,
    };
  });
  return Response.json({ themes: out });
}
