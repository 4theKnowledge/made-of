// The Collections and Run history pages as data (T-0560): one loader per
// page, shared by the web's Server Components (/account/collections,
// /account/combine) and the JSON routes the app reads
// (GET /api/account/collections, GET /api/account/combine), so the two
// can't drift. Each returns exactly what its page renders, already in its
// JSON shape (ISO dates), checked by @made-of/contract/account.
//
// No run state, seeds or RNG (D14): runs come from finished `progress`
// rows, never from `combine_runs`.

import { inArray } from "drizzle-orm";
import type { z } from "zod";
import type { AccountCollections, AccountCombine } from "@made-of/contract/account";
import { getDb, schema } from "@/db/client";
import { getLiveSnapshot } from "@/graph/live";
import { loadAccountCollections, type ScopeCollection } from "./collections";
import { loadAccountStats } from "./load";
import { loadCombineRunHistory } from "./runs";

export type CollectionsView = z.infer<(typeof AccountCollections)["response"]>;
export type CollectionsScopeView = CollectionsView["endless"];
export type RunHistoryView = z.infer<(typeof AccountCombine)["response"]>;
export type RunHistoryRun = RunHistoryView["runs"][number];

/** How many finished runs the Run history page lists. */
export const RUN_HISTORY_LIMIT = 50;

// Only "everything" has a daily leaderboard today: see THEMES in
// src/app/api/combine/daily/leaderboard/route.ts. When more themes grow
// leaderboards, widen this (or move it into that route).
const LEADERBOARD_THEMES = new Set(["everything"]);
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** The Collections page: discoveries by scope, live items only, newest first. */
export async function loadCollectionsView(userId: string): Promise<CollectionsView> {
  const [collections, live] = await Promise.all([loadAccountCollections(userId), getLiveSnapshot()]);
  const scope = (s: ScopeCollection): CollectionsScopeView => ({
    total: s.total,
    byTier: s.byTier,
    items: s.items.map((it) => ({
      slug: it.slug,
      code: live.itemCodes.toCode(it.slug) ?? null,
      name: it.name,
      tier: it.tier,
      kind: it.kind,
      symbol: it.symbol,
      pictogram: it.pictogram,
      firstFoundAt: it.firstFoundAt.toISOString(),
    })),
  });
  return { endless: scope(collections.endless), daily: scope(collections.daily) };
}

/**
 * The Run history page: personal bests, the most recent daily's board (when
 * its theme has one), the theme filter chips, and the latest finished runs.
 */
export async function loadRunHistoryView(userId: string): Promise<RunHistoryView> {
  const [runs, stats] = await Promise.all([
    loadCombineRunHistory(userId, RUN_HISTORY_LIMIT),
    loadAccountStats(userId),
  ]);

  // Theme chips from the themes in this player's history, resolved once.
  const codes = Array.from(new Set(runs.map((r) => r.theme)));
  const labelRows =
    codes.length === 0
      ? []
      : await getDb()
          .select({ code: schema.combineThemes.code, label: schema.combineThemes.label })
          .from(schema.combineThemes)
          .where(inArray(schema.combineThemes.code, codes));
  const labels = new Map(labelRows.map((r) => [r.code, r.label]));
  const themes = codes
    .map((code) => ({ code, label: labels.get(code) ?? code }))
    .sort((a, b) => a.label.localeCompare(b.label));

  const latestDaily = runs.find((r) => r.mode === "daily" && r.daily !== null);
  const leaderboard =
    latestDaily?.daily && DAY_KEY.test(latestDaily.daily) && LEADERBOARD_THEMES.has(latestDaily.theme)
      ? { day: latestDaily.daily, theme: latestDaily.theme, themeLabel: latestDaily.themeLabel }
      : null;

  const c = stats.combine;
  const byBest = <T extends { bestScore: number }>(o: Record<string, T>) =>
    Object.entries(o).sort((a, b) => b[1].bestScore - a[1].bestScore);

  return {
    bests: {
      bestScoreEver: c.bestScoreEver,
      totalScoreEver: c.totalScoreEver,
      totalRuns: c.totalRuns,
      byTheme: byBest(c.bestByTheme).map(([theme, b]) => ({ theme, bestScore: b.bestScore })),
      byFastTheme: byBest(c.bestByFastTheme).map(([theme, b]) => ({
        theme,
        bestScore: b.bestScore,
        totalRuns: b.totalRuns,
      })),
    },
    leaderboard,
    themes,
    runs: runs.map((r) => ({
      id: r.id,
      theme: r.theme,
      themeLabel: r.themeLabel,
      // The loader folds legacy "classic" into endless already.
      mode: r.mode === "classic" ? "endless" : r.mode,
      daily: r.daily,
      chapter: r.chapter,
      ...(r.startLevel ? { startLevel: r.startLevel } : {}),
      score: r.score,
      made: r.made,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}
