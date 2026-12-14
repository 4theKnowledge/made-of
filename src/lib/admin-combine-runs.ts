import { and, desc, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { ENGINE_VERSION } from "@/combine/engine";
import { liveBundleKey } from "@/combine/bundle-pin";
import type { ServerMode } from "@/combine/server-engine";

/** What content an active run plays on, against what's live now (T-0775):
 *  `current` = the live bundle; `older` = pinned before a later content
 *  change, keeps playing to the end; `unpinned` = started before pinning
 *  (T-0767), plays live content and ends on the next play-affecting
 *  approval. */
export type RunContent = "current" | "older" | "unpinned";

export interface AdminActiveRun {
  id: string;
  theme: string;
  mode: string;
  /** The daily's day key; null for endless runs. */
  day: string | null;
  /** The player's public handle; null for a guest or a player with none. */
  handle: string | null;
  guest: boolean;
  createdAt: string;
  /** When the run last changed (a move or checkpoint). */
  updatedAt: string;
  score: number | null;
  moves: number | null;
  /** Endless level (chapter + 1); null for dailies. */
  level: number | null;
  content: RunContent;
  /** Started on an older engine: ends when next read (CLAUDE.md). */
  staleEngine: boolean;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Every active Combine run, most recently played first. Admin-only.
 *  Players are named by handle only, never email or name (T-0775). */
export async function listActiveCombineRuns(limit = 500): Promise<AdminActiveRun[]> {
  const db = getDb();
  const r = schema.combineRuns;
  const rows = await db
    .select({
      id: r.id,
      theme: r.theme,
      mode: r.mode,
      dailyKey: r.dailyKey,
      ownerKind: r.ownerKind,
      handle: schema.authUser.handle,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      bundleKey: r.bundleKey,
      engineVersion: r.engineVersion,
      // The few fields shown, not the whole state.
      score: sql<unknown>`${r.stateJson}->'score'`,
      moves: sql<unknown>`${r.stateJson}->'moves'`,
      chapter: sql<unknown>`${r.stateJson}->'chapter'`,
    })
    .from(r)
    .leftJoin(schema.authUser, and(eq(r.ownerKind, "user"), eq(schema.authUser.id, r.ownerId)))
    .where(eq(r.status, "active"))
    .orderBy(desc(r.updatedAt))
    .limit(limit);

  // One live key per (mode, theme, day); cached per snapshot.
  const liveKeys = new Map<string, Promise<string | null>>();
  const liveKeyFor = (mode: string, theme: string, day: string | null) => {
    const slot = `${mode}|${theme}|${day ?? ""}`;
    let k = liveKeys.get(slot);
    if (!k) {
      k = mode === "endless" || mode === "daily"
        ? liveBundleKey(mode as ServerMode, theme, day).catch(() => null)
        : Promise.resolve(null);
      liveKeys.set(slot, k);
    }
    return k;
  };

  return Promise.all(
    rows.map(async (row): Promise<AdminActiveRun> => {
      const day = row.mode === "daily" && row.dailyKey ? row.dailyKey : null;
      const live = row.bundleKey ? await liveKeyFor(row.mode, row.theme, day) : null;
      const chapter = num(row.chapter);
      return {
        id: row.id,
        theme: row.theme,
        mode: row.mode,
        day,
        handle: row.handle ?? null,
        guest: row.ownerKind !== "user",
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        score: num(row.score),
        moves: num(row.moves),
        level: row.mode === "endless" && chapter !== null ? chapter + 1 : null,
        content: !row.bundleKey ? "unpinned" : row.bundleKey === live ? "current" : "older",
        staleEngine: row.engineVersion !== ENGINE_VERSION,
      };
    }),
  );
}
