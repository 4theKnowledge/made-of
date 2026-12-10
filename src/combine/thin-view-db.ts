/**
 * The DB-bound half of the thin-client views (T-0557): the theme bundle
 * cache, loading an owner's run for a read-only route, and a player's
 * collection. Contract-tested (src/contract/__tests__/combine-runs.contract.test.ts);
 * the pure views are in thin-view.ts.
 */

import { NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { bundleForRun, isEngineVersionCurrent, type ServerMode } from "@/combine/server-engine";
import { upgradeState, type GameState } from "@/combine/engine";
import type { ThemeBundle } from "@/combine/types";
import { getRunForOwner } from "@/combine/run-store";
import type { CombineRun } from "@/db/schema";
import { scopeForRun } from "@/combine/discoveries-writer";
import { readAnonId, type RunOwner } from "@/lib/anon-session";
import { getSession } from "@/lib/session";
import { devHooksAllowed } from "@/lib/dev-gate";
import { getDb, schema } from "@/db/client";
import { getLiveSnapshot } from "@/graph/live";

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
 *  signed-in user id. Dev-gated like `/move` (D14 is dev-only until the
 *  move API ships). Ended runs still answer, so the game-over screen can
 *  open them; invalidated and stale-engine runs don't. */
export async function openThinRun(
  req: Request,
  id: string,
): Promise<Response | { run: CombineRun; state: GameState; bundle: ThemeBundle; userId: string | null }> {
  if (!devHooksAllowed(req)) return new NextResponse(null, { status: 404 });
  const session = await getSession();
  const userId = session?.user?.id ?? null;
  const anonId = userId ? null : await readAnonId();
  const owner: RunOwner | null = userId ? { kind: "user", id: userId } : anonId ? { kind: "anon", id: anonId } : null;
  if (!owner) return NextResponse.json({ error: "no identity" }, { status: 401 });
  const run = await getRunForOwner(id, owner);
  if (!run) return NextResponse.json({ error: "run not found" }, { status: 404 });
  if (run.status === "invalidated") {
    return NextResponse.json({ error: "run not active", status: run.status, epoch: run.epoch }, { status: 409 });
  }
  if (!isEngineVersionCurrent(run.engineVersion)) {
    return NextResponse.json({ error: "engine version mismatch", engineVersionMismatch: true }, { status: 409 });
  }
  let bundle: ThemeBundle;
  try {
    bundle = await cachedBundle(run.mode as ServerMode, run.theme, run.dailyKey || null);
  } catch (err) {
    console.error("[runs/thin] bundle build failed:", err);
    return NextResponse.json({ error: "bundle unavailable" }, { status: 500 });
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
