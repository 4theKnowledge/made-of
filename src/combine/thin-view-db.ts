/**
 * The DB-bound half of the thin-client views (T-0557): the theme bundle
 * cache, loading an owner's run for a read-only route, and a player's
 * collection. Contract-tested (src/contract/__tests__/combine-runs.contract.test.ts);
 * the pure views are in thin-view.ts.
 */

import { and, asc, eq, inArray, or } from "drizzle-orm";
import { bundleForRun, isEngineVersionCurrent, type ServerMode } from "@/combine/server-engine";
import { upgradeState, type GameState } from "@/combine/engine";
import type { ThemeBundle } from "@/combine/types";
import { getRunForOwner } from "@/combine/run-store";
import type { CombineRun } from "@/db/schema";
import { scopeForRun } from "@/combine/discoveries-writer";
import { requestRunOwner } from "@/api/combine/request";
import { getDb, schema } from "@/db/client";
import { getLiveSnapshot } from "@/graph/live";
import type { CardLinkRow } from "@/combine/thin-view";

/** Bundles by live snapshot + mode + theme. Keyed on the snapshot object,
 *  so an admin edit (which swaps the snapshot) drops the cache. */
const bundleCache = new WeakMap<object, Map<string, ThemeBundle>>();

export async function cachedBundle(mode: ServerMode, theme: string, dailyKey: string | null): Promise<ThemeBundle> {
  const live = await getLiveSnapshot();
  let byKey = bundleCache.get(live);
  if (!byKey) {
    byKey = new Map();
    bundleCache.set(live, byKey);
  }
  const key = `${mode}|${theme}|${dailyKey ?? ""}`;
  const hit = byKey.get(key);
  if (hit) return hit;
  const built = await bundleForRun(mode, theme, dailyKey);
  byKey.set(key, built);
  return built;
}

/* ---------- read routes for the thin client (T-0557) ---------- */

/** An owner's run, loaded for a read-only thin-client route (the detail
 *  card, the collection book): the stored state, its bundle and the
 *  signed-in user id. Owner-checked like `/move` (T-0586). Ended runs still answer, so the game-over screen can
 *  open them; invalidated and stale-engine runs don't. */
export async function openThinRun(
  req: Request,
  id: string,
): Promise<Response | { run: CombineRun; state: GameState; bundle: ThemeBundle; userId: string | null }> {
  const owner = await requestRunOwner(req);
  const userId = owner?.kind === "user" ? owner.id : null;
  if (!owner) return Response.json({ error: "no identity" }, { status: 401 });
  const run = await getRunForOwner(id, owner);
  if (!run) return Response.json({ error: "run not found" }, { status: 404 });
  if (run.status === "invalidated") {
    return Response.json({ error: "run not active", status: run.status, epoch: run.epoch }, { status: 409 });
  }
  if (!isEngineVersionCurrent(run.engineVersion)) {
    return Response.json({ error: "engine version mismatch", engineVersionMismatch: true }, { status: 409 });
  }
  let bundle: ThemeBundle;
  try {
    bundle = await cachedBundle(run.mode as ServerMode, run.theme, run.dailyKey || null);
  } catch (err) {
    console.error("[runs/thin] bundle build failed:", err);
    return Response.json({ error: "bundle unavailable" }, { status: 500 });
  }
  return { run, state: upgradeState(run.stateJson as unknown as GameState), bundle, userId };
}

/** The signed-in player's collection in the run's scope (endless or the
 *  daily's own, T-0383): item id → first found (ms), and the recipe
 *  signatures they've made each with. Guests have none. */
export async function loadCollection(userId: string | null, dailyKey: string | null) {
  const found = new Map<string, number>();
  const signatures = new Map<string, ReadonlySet<string>>();
  if (!userId) return { found, signatures };
  const d = schema.combineDiscoveries;
  const rows = await getDb()
    .select({ itemId: d.itemId, firstFoundAt: d.firstFoundAt, recipeSignatures: d.recipeSignatures })
    .from(d)
    .where(and(eq(d.userId, userId), eq(d.scope, scopeForRun(dailyKey))));
  for (const r of rows) {
    found.set(r.itemId, r.firstFoundAt.getTime());
    if (r.recipeSignatures.length) signatures.set(r.itemId, new Set(r.recipeSignatures));
  }
  return { found, signatures };
}


/** Which of `ids` the signed-in player had already found in the run's
 *  scope (for the discovery card's "first time"). Guests have none. */
export async function knownBefore(userId: string | null, dailyKey: string | null, ids: string[]): Promise<Set<string>> {
  if (!userId || ids.length === 0) return new Set();
  const d = schema.combineDiscoveries;
  const rows = await getDb()
    .select({ itemId: d.itemId })
    .from(d)
    .where(and(eq(d.userId, userId), eq(d.scope, scopeForRun(dailyKey)), inArray(d.itemId, ids)));
  return new Set(rows.map((r) => r.itemId));
}

/** What a thin view needs beyond the state (T-0617): a daily run's
 *  collection in its own scope, as item ids. Endless runs carry theirs in
 *  `state.lifetimeKnown`, and guests have none, so both get []. */
export async function scopeKnownFor(userId: string | null, dailyKey: string | null): Promise<string[]> {
  if (!userId || !dailyKey) return [];
  const d = schema.combineDiscoveries;
  const rows = await getDb()
    .select({ itemId: d.itemId })
    .from(d)
    .where(and(eq(d.userId, userId), eq(d.scope, scopeForRun(dailyKey))));
  return rows.map((r) => r.itemId);
}

/**
 * The links behind a card's Evidence view (T-0762): those of the given
 * recipes, and the item's own, with their evidence and sources in order.
 * Never a canary. Three queries, whatever the count.
 */
export async function loadCardLinks(recipeIds: string[], itemId: string): Promise<CardLinkRow[]> {
  const db = getDb();
  const l = schema.links;
  const links = await db
    .select()
    .from(l)
    .where(and(eq(l.isCanary, false), recipeIds.length ? or(inArray(l.recipeId, recipeIds), eq(l.itemId, itemId)) : eq(l.itemId, itemId)));
  if (links.length === 0) return [];
  const ev = schema.linkEvidence;
  const evidence = await db
    .select()
    .from(ev)
    .where(inArray(ev.linkId, links.map((x) => x.id)))
    .orderBy(asc(ev.position));
  const es = schema.evidenceSources;
  const cites = evidence.length
    ? await db
        .select({ evidenceId: es.evidenceId, position: es.position, source: schema.sources })
        .from(es)
        .innerJoin(schema.sources, eq(es.sourceId, schema.sources.id))
        .where(inArray(es.evidenceId, evidence.map((e) => e.id)))
        .orderBy(asc(es.position))
    : [];
  return links.map((x) => ({
    recipeId: x.recipeId,
    itemId: x.itemId,
    type: x.type,
    targetItemId: x.targetItemId,
    confidence: x.confidence,
    note: x.note,
    evidence: evidence
      .filter((e) => e.linkId === x.id)
      .map((e) => ({
        type: e.type,
        stance: e.stance,
        summary: e.summary,
        sources: cites
          .filter((c) => c.evidenceId === e.id)
          .map((c) => ({ title: c.source.title, authors: c.source.authors, year: c.source.year, url: c.source.url, kind: c.source.kind })),
      })),
  }));
}
