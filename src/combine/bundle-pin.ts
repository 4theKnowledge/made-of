/**
 * Pinned run bundles (T-0767).
 *
 * A run plays on the theme bundle it started on, not on whatever the live
 * snapshot says now. Before this, every KB approval or admin content edit
 * ended (banked) every active run in the changed themes, because the
 * server rebuilds the bundle per move and the stored state was dealt from
 * the old one.
 *
 * - `pinBundle` stores a bundle once per distinct content (keyed by a hash
 *   of its serialised form) and returns the key. `/runs/start` stamps the
 *   key on the run.
 * - `bundleForStoredRun` gives every route that replays a run's moves the
 *   run's own bundle: the pinned one when the run has a key, the live one
 *   for runs started before pinning.
 * - Pinned bundles are always the serialised form loaded back
 *   (`hydrateBundle`), the same path the app and the web board play on
 *   (the recorded-run fixtures replay on it too), so a bundle served from
 *   memory and one loaded from Postgres after a restart are identical.
 *
 * Content changes reach new runs only. Engine changes are separate: an
 * ENGINE_VERSION bump still ends runs (server-engine.ts).
 */

import { createHash } from "node:crypto";
import { and, eq, inArray, isNotNull, lt, notInArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { getLiveSnapshot } from "@/graph/live";
import { bundleForRun, type ServerMode } from "./server-engine";
import { hydrateBundle, serialiseBundle, type SerialisedBundle } from "./serialise";
import type { ThemeBundle } from "./types";

/** The content key of a serialised bundle: a hash of its JSON. Builds from
 *  the same snapshot serialise identically, so the same content gets the
 *  same key; a key mismatch would only cost a duplicate row. */
export function bundleContentKey(s: SerialisedBundle): string {
  return createHash("sha256").update(JSON.stringify(s)).digest("hex").slice(0, 32);
}

/* ---------- live bundles, cached per snapshot ---------- */

/** Bundles by live snapshot + mode + theme. Keyed on the snapshot object,
 *  so an admin edit (which swaps the snapshot) drops the cache. Holds the
 *  build's promise, not its result, so starts that arrive while it builds
 *  share it (T-0782): after a big approval, each "try again" used to start
 *  another full build of the same bundle and they piled up on one core. */
const liveCache = new WeakMap<object, Map<string, Promise<ThemeBundle>>>();

/** Share one in-flight promise per key; forget it if it fails, so the next
 *  caller retries instead of getting the same error forever. */
function shared<T>(byKey: Map<string, Promise<T>>, key: string, make: () => Promise<T>): Promise<T> {
  const hit = byKey.get(key);
  if (hit) return hit;
  const p = make();
  byKey.set(key, p);
  p.catch(() => {
    if (byKey.get(key) === p) byKey.delete(key);
  });
  return p;
}

/** The live bundle for (mode, theme), built once per snapshot. */
export async function cachedBundle(mode: ServerMode, theme: string, dailyKey: string | null): Promise<ThemeBundle> {
  const live = await getLiveSnapshot();
  let byKey = liveCache.get(live);
  if (!byKey) {
    byKey = new Map();
    liveCache.set(live, byKey);
  }
  return shared(byKey, `${mode}|${theme}|${dailyKey ?? ""}`, () => bundleForRun(mode, theme, dailyKey));
}

/* ---------- pinned bundles ---------- */

interface Pinned {
  bundle: ThemeBundle;
  serialised: SerialisedBundle;
}

/** Pinned bundles by key, most recently used last. A handful of content
 *  versions are in play at once (one per theme and mode, plus the older
 *  ones long runs still hold), so a small cap is plenty. */
const PIN_CACHE_MAX = 32;
const g = globalThis as unknown as { __combinePinned?: Map<string, Pinned>; __combinePinnedLive?: WeakMap<object, Map<string, string>> };
const pinned: Map<string, Pinned> = (g.__combinePinned ??= new Map());
/** The key of the live bundle per snapshot + mode + theme, so pinning the
 *  live bundle costs one hash per snapshot, not one per start. */
const liveKeys: WeakMap<object, Map<string, string>> = (g.__combinePinnedLive ??= new WeakMap());

function remember(key: string, p: Pinned): Pinned {
  pinned.delete(key);
  pinned.set(key, p);
  while (pinned.size > PIN_CACHE_MAX) {
    const oldest = pinned.keys().next().value;
    if (oldest === undefined) break;
    pinned.delete(oldest);
  }
  return p;
}

/** Load a serialised bundle the way it comes back from Postgres. */
function fromSerialised(s: SerialisedBundle): Pinned {
  const plain = JSON.parse(JSON.stringify(s)) as SerialisedBundle;
  return { bundle: hydrateBundle(plain), serialised: plain };
}

/** Store a bundle (once per content) and return its key and the pinned
 *  bundle, which is what the run must play on from its first move. */
export async function pinBundle(
  built: ThemeBundle,
  mode: ServerMode,
  theme: string,
): Promise<{ key: string; bundle: ThemeBundle; serialised: SerialisedBundle }> {
  const serialised = serialiseBundle(built);
  const key = bundleContentKey(serialised);
  const hit = pinned.get(key);
  if (hit) {
    remember(key, hit);
    return { key, ...hit };
  }
  const p = fromSerialised(serialised);
  await getDb()
    .insert(schema.combineBundles)
    .values({ key, theme, mode, bundle: p.serialised as unknown as object })
    .onConflictDoNothing();
  remember(key, p);
  return { key, ...p };
}

/** Pin the live bundle for (mode, theme): the bundle a new run starts on. */
export async function pinLiveBundle(
  mode: ServerMode,
  theme: string,
  dailyKey: string | null,
): Promise<{ key: string; bundle: ThemeBundle; serialised: SerialisedBundle }> {
  const { known, record, pinning } = await liveSlot(mode, theme, dailyKey);
  if (known) {
    const p = await loadPinnedBundle(known);
    if (p) return { key: known, ...p };
  }
  // One pin (serialise, hash, store) per snapshot and slot at a time (T-0782).
  return shared(pinning, "pin", async () => {
    const res = await pinBundle(await cachedBundle(mode, theme, dailyKey), mode, theme);
    record(res.key);
    return res;
  });
}

/** The live snapshot's known key for (mode, theme, day), and a way to
 *  record it: keys are cached per snapshot, so a reload starts fresh. */
async function liveSlot(mode: ServerMode, theme: string, dailyKey: string | null) {
  const live = await getLiveSnapshot();
  let byKey = liveKeys.get(live);
  if (!byKey) {
    byKey = new Map();
    liveKeys.set(live, byKey);
  }
  const slot = `${mode}|${theme}|${dailyKey ?? ""}`;
  const map = byKey;
  let inflight = pinsInFlight.get(live);
  if (!inflight) {
    inflight = new Map();
    pinsInFlight.set(live, inflight);
  }
  let pinning = inflight.get(slot);
  if (!pinning) {
    pinning = new Map();
    inflight.set(slot, pinning);
  }
  return { known: map.get(slot) ?? null, record: (key: string) => map.set(slot, key), pinning };
}

/** In-flight live pins per snapshot and slot (T-0782). */
const pinsInFlight = new WeakMap<object, Map<string, Map<string, Promise<{ key: string; bundle: ThemeBundle; serialised: SerialisedBundle }>>>>();

/** The content key of the live bundle for (mode, theme, day), without
 *  storing it: for comparing a run's pinned key with what's live now
 *  (admin active runs, T-0775). */
export async function liveBundleKey(mode: ServerMode, theme: string, dailyKey: string | null): Promise<string> {
  const { known, record } = await liveSlot(mode, theme, dailyKey);
  if (known) return known;
  const key = bundleContentKey(serialiseBundle(await cachedBundle(mode, theme, dailyKey)));
  record(key);
  return key;
}

/** A pinned bundle by key, or null when no row has it. */
export async function loadPinnedBundle(key: string): Promise<Pinned | null> {
  const hit = pinned.get(key);
  if (hit) return remember(key, hit);
  const [row] = await getDb()
    .select({ bundle: schema.combineBundles.bundle })
    .from(schema.combineBundles)
    .where(eq(schema.combineBundles.key, key))
    .limit(1);
  if (!row) return null;
  return remember(key, fromSerialised(row.bundle as unknown as SerialisedBundle));
}

/** The bundle a stored run replays on: its pinned bundle, or the live one
 *  for a run started before pinning (T-0767). A pinned run whose row has
 *  gone (it shouldn't: prune keeps every key an active run holds) falls
 *  back to live, like an unpinned run. */
export async function bundleForStoredRun(run: {
  mode: string;
  theme: string;
  dailyKey: string | null;
  bundleKey: string | null;
}): Promise<ThemeBundle> {
  if (run.bundleKey) {
    const p = await loadPinnedBundle(run.bundleKey);
    if (p) return p.bundle;
    console.warn(`[bundle-pin] run bundle ${run.bundleKey} missing; using the live bundle`);
  }
  return cachedBundle(run.mode as ServerMode, run.theme, run.dailyKey || null);
}

/** How long an unused pinned bundle is kept: a margin so a bundle pinned
 *  moments before its run row is written is never pruned under it. */
export const PRUNE_AFTER_MS = 24 * 60 * 60 * 1000;

/** Delete pinned bundles no active run holds, older than PRUNE_AFTER_MS.
 *  Returns how many went. Run by the daily job (src/lib/jobs). */
export async function pruneBundles(now = new Date()): Promise<number> {
  const db = getDb();
  const held = db
    .selectDistinct({ key: schema.combineRuns.bundleKey })
    .from(schema.combineRuns)
    .where(and(eq(schema.combineRuns.status, "active"), isNotNull(schema.combineRuns.bundleKey)));
  const gone = await db
    .delete(schema.combineBundles)
    .where(
      and(
        lt(schema.combineBundles.createdAt, new Date(now.getTime() - PRUNE_AFTER_MS)),
        notInArray(schema.combineBundles.key, held),
      ),
    )
    .returning({ key: schema.combineBundles.key });
  for (const r of gone) pinned.delete(r.key);
  return gone.length;
}

/** Active pinned runs in the given themes: the runs a content change
 *  leaves playing on the content they started on. For the impact report. */
export async function countPinnedRuns(themes: string[]): Promise<number> {
  if (themes.length === 0) return 0;
  const [row] = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.combineRuns)
    .where(and(eq(schema.combineRuns.status, "active"), inArray(schema.combineRuns.theme, themes), isNotNull(schema.combineRuns.bundleKey)));
  return row?.n ?? 0;
}
