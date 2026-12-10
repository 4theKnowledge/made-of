import { NextResponse, type NextRequest } from "next/server";
import { performance } from "node:perf_hooks";
import { readAnonId, type RunOwner } from "@/lib/anon-session";
import { getSession } from "@/lib/session";
import { devHooksAllowed } from "@/lib/dev-gate";
import {
  bundleForRun,
  isEngineVersionCurrent,
  validateActionShape,
  type ServerMode,
} from "@/combine/server-engine";
import { getRunForOwner, saveRunMove } from "@/combine/run-store";
import { writeDiscoveriesFromState } from "@/combine/discoveries-writer";
import { reduce, upgradeState, type Action, type Event, type GameState } from "@/combine/engine";
import { clientView, diffViews } from "@made-of/core/combine/move-view";
import { findHint, type HintResult } from "@/combine/hint";
import { getLiveSnapshot } from "@/graph/live";
import { computePreview, type Preview } from "@/components/combine/board-parts/types";
import type { ThemeBundle } from "@/combine/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * SPIKE (T-0528): one Combine move, applied on the server. Dev only: it
 * answers 404 unless `devHooksAllowed` passes (src/lib/dev-gate.ts), so
 * production never serves it and the web client doesn't use it.
 *
 * Body: { seq, action, full? }
 *   seq    the run's event count after this action (stored count + 1).
 *          seq == stored count with the same action as the last move
 *          returns that move's stored answer (a retried request); any
 *          other seq is a 409 carrying the expected seq and the view.
 *   action one engine action, exactly as the client reducer takes it.
 *   full   send the whole client view instead of a diff.
 *
 * Per move: one session lookup, one row read (the stored state), one
 * bundle build (or the in-process cache with `x-move-bundle-cache: 1`),
 * one reduce, one conditional UPDATE of state + event count. Discoveries
 * are written only on a move that made one. Moves the reducer refuses
 * outright (same state back, or only a "nope") are not saved and don't
 * use up the seq.
 *
 * The response carries `Server-Timing` (auth, load, bundle, step, save,
 * disc, view, total) and the same numbers in `timings`.
 *
 * T-0547 (the native board): each answer also carries `items`, the
 * name, tier, kind and slug of every item id the move brought into view
 * that the previous view didn't have, so a thin client can draw tiles
 * without the theme bundle. `GET` returns the run's current view, seq,
 * affordances and the items for everything in it: what a thin client
 * loads after /runs/start (whose state still carries rng and seed).
 */

/** Last answered move per run, so a retried request gets the same answer
 *  without reapplying. In-process only: fine for a single instance spike.
 *  Kept on globalThis so a dev-server module reload doesn't drop it. */
type LastMove = Map<string, { seq: number; action: string; body: unknown }>;
const g = globalThis as unknown as { __combineLastMove?: LastMove };
const lastMove: LastMove = (g.__combineLastMove ??= new Map());
const LAST_MOVE_MAX = 5000;

/** Bundles by live snapshot + mode + theme, opt-in per request so both
 *  costs can be measured. Keyed on the snapshot object, so an admin edit
 *  (which swaps the snapshot) drops the cache. */
const bundleCache = new WeakMap<object, Map<string, ThemeBundle>>();

async function cachedBundle(mode: ServerMode, theme: string, dailyKey: string | null): Promise<ThemeBundle> {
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

/** What a thin client needs to draw affordances without the recipe list:
 *  for each tray and hold tile, the cells where it makes something the
 *  player already knows (the drop-target glow), and which board cells can
 *  be promoted (the promote badge). */
function affordances(bundle: ThemeBundle, state: GameState) {
  const known = state.lifetimeKnown ?? [];
  const targets: Record<string, Record<number, Preview>> = {};
  const add = (source: "tray" | "hold", tiles: Array<string | null>) => {
    tiles.forEach((t, slot) => {
      if (t == null) return;
      const p = computePreview(bundle, state, { source, slot }, known);
      if (p.size) targets[`${source}:${slot}`] = Object.fromEntries(p);
    });
  };
  add("tray", state.tray);
  add("hold", state.hold);
  const promote: number[] = [];
  state.board.forEach((id, cell) => {
    if (id && (bundle.byIngredient.get(id) ?? []).some((r) => r.all.length === 1 && r.all[0] === id)) {
      promote.push(cell);
    }
  });
  return { targets, promote };
}

/** What a thin client needs to draw an item: never recipes. */
interface CatalogItem {
  name: string;
  slug: string;
  tier: string;
  kind: string;
  symbol: string | null;
  /** Used as a tool ("made with") somewhere: the tray's tool badge. */
  tool?: true;
}

/** Every bundle item id found anywhere in `values` (strings, array
 *  entries, object keys and values), e.g. a view, events, affordances. */
function itemIds(bundle: ThemeBundle, values: unknown[]): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === "string") {
      if (bundle.items.has(v)) out.add(v);
    } else if (Array.isArray(v)) {
      for (const x of v) walk(x);
    } else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (bundle.items.has(k)) out.add(k);
        walk(x);
      }
    }
  };
  for (const v of values) walk(v);
  return out;
}

function catalog(bundle: ThemeBundle, ids: Iterable<string>, skip?: ReadonlySet<string>) {
  const items: Record<string, CatalogItem> = {};
  for (const id of ids) {
    if (skip?.has(id)) continue;
    const it = bundle.items.get(id);
    if (!it) continue;
    items[id] = {
      name: it.name,
      slug: it.slug,
      tier: it.tier,
      kind: it.kind,
      symbol: it.symbol,
      ...(bundle.tools.has(id) ? { tool: true as const } : {}),
    };
  }
  return items;
}

async function ownerFor(): Promise<{ owner: RunOwner | null; admin: boolean; userId: string | null }> {
  const session = await getSession();
  const userId = session?.user?.id ?? null;
  const anonId = userId ? null : await readAnonId();
  const owner: RunOwner | null = userId
    ? { kind: "user", id: userId }
    : anonId
      ? { kind: "anon", id: anonId }
      : null;
  const admin = (session?.user as { role?: string } | undefined)?.role === "admin";
  return { owner, admin, userId };
}

/** The run's current client view, for a thin client to draw from. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!devHooksAllowed(req)) return new NextResponse(null, { status: 404 });
  const { owner } = await ownerFor();
  if (!owner) return NextResponse.json({ error: "no identity" }, { status: 401 });
  const { id } = await params;
  const run = await getRunForOwner(id, owner);
  if (!run) return NextResponse.json({ error: "run not found" }, { status: 404 });
  if (run.status !== "active") {
    return NextResponse.json({ error: "run not active", status: run.status, epoch: run.epoch }, { status: 409 });
  }
  if (!isEngineVersionCurrent(run.engineVersion)) {
    return NextResponse.json({ error: "engine version mismatch", engineVersionMismatch: true }, { status: 409 });
  }
  let bundle: ThemeBundle;
  try {
    bundle =
      req.headers.get("x-move-bundle-cache") === "1"
        ? await cachedBundle(run.mode as ServerMode, run.theme, run.dailyKey || null)
        : await bundleForRun(run.mode as ServerMode, run.theme, run.dailyKey || null);
  } catch (err) {
    console.error("[runs/move] bundle build failed:", err);
    return NextResponse.json({ error: "bundle unavailable" }, { status: 500 });
  }
  const state = upgradeState(run.stateJson as unknown as GameState);
  const view = clientView(state);
  const afford = affordances(bundle, state);
  return NextResponse.json({
    seq: run.eventCount,
    state: view,
    affordances: afford,
    items: catalog(bundle, itemIds(bundle, [view, afford])),
    startedAt: run.startedAt?.toISOString() ?? null,
  });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!devHooksAllowed(req)) return new NextResponse(null, { status: 404 });
  const t0 = performance.now();
  const timings: Record<string, number> = {};
  let mark = t0;
  const lap = (name: string) => {
    const now = performance.now();
    timings[name] = Math.round((now - mark) * 100) / 100;
    mark = now;
  };

  const { owner, admin, userId } = await ownerFor();
  if (!owner) return NextResponse.json({ error: "no identity" }, { status: 401 });
  lap("auth");

  const { id } = await params;
  let body: { seq?: unknown; action?: unknown; full?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const seq = typeof body.seq === "number" && Number.isInteger(body.seq) ? body.seq : null;
  if (seq === null || seq < 1) return NextResponse.json({ error: "invalid seq" }, { status: 400 });
  if (!validateActionShape(body.action)) return NextResponse.json({ error: "invalid action" }, { status: 400 });
  const action = body.action as Action;
  const actionKey = JSON.stringify(action);
  if (action.type.startsWith("debug-") && !admin) {
    return NextResponse.json({ error: `debug action rejected: ${action.type}` }, { status: 422 });
  }

  const run = await getRunForOwner(id, owner);
  lap("load");
  if (!run) return NextResponse.json({ error: "run not found" }, { status: 404 });
  if (run.status !== "active") {
    return NextResponse.json({ error: "run not active", status: run.status, epoch: run.epoch }, { status: 409 });
  }
  if (!isEngineVersionCurrent(run.engineVersion)) {
    return NextResponse.json({ error: "engine version mismatch", engineVersionMismatch: true }, { status: 409 });
  }
  const prev = upgradeState(run.stateJson as unknown as GameState);

  if (seq === run.eventCount) {
    const last = lastMove.get(run.id);
    if (last && last.seq === seq && last.action === actionKey) {
      return NextResponse.json({ ...(last.body as object), replayed: true });
    }
  }
  if (seq !== run.eventCount + 1) {
    return NextResponse.json(
      { error: "seq mismatch", expected: run.eventCount + 1, state: clientView(prev) },
      { status: 409 },
    );
  }

  let bundle: ThemeBundle;
  try {
    bundle =
      req.headers.get("x-move-bundle-cache") === "1"
        ? await cachedBundle(run.mode as ServerMode, run.theme, run.dailyKey || null)
        : await bundleForRun(run.mode as ServerMode, run.theme, run.dailyKey || null);
  } catch (err) {
    console.error("[runs/move] bundle build failed:", err);
    return NextResponse.json({ error: "bundle unavailable" }, { status: 500 });
  }
  lap("bundle");

  // The hint is worked out from the board before the charge is spent; a
  // thin client has no recipes to find one itself.
  let hint: HintResult | null = null;
  if (action.type === "hint") {
    const found = new Set([...prev.found, ...(prev.lifetimeKnown ?? [])]);
    hint = findHint(bundle, {
      board: prev.board,
      size: prev.n,
      tray: prev.tray,
      hold: prev.hold,
      chapter: prev.chapter,
      found,
    });
  }
  const result = reduce(prev, bundle, action);
  const events: Event[] = result.events;
  lap("step");

  const noop =
    result.state === prev || (events.length > 0 && events.every((e) => e.type === "nope"));
  let newSeq = run.eventCount;
  if (!noop) {
    const saved = await saveRunMove(run.id, result.state, run.eventCount);
    if (!saved) {
      return NextResponse.json({ error: "seq raced" }, { status: 409 });
    }
    newSeq = saved.eventCount;
  }
  lap("save");

  if (userId && events.some((e) => e.type === "discovery")) {
    try {
      await writeDiscoveriesFromState(userId, result.state);
    } catch (err) {
      console.error("[runs/move] discovery write failed:", err);
    }
  }
  lap("disc");

  const prevView = clientView(prev);
  const nextView = clientView(result.state);
  const diff = diffViews(prevView, nextView);
  const afford = affordances(bundle, result.state);
  // A refused hint (no charges left) is a noop: it must not leak the hint.
  const sentHint = hint && !noop ? hint : null;
  const items = catalog(
    bundle,
    itemIds(bundle, [nextView, events, afford, sentHint]),
    itemIds(bundle, [prevView]),
  );
  const bytes = {
    storedState: JSON.stringify(result.state).length,
    fullView: JSON.stringify(nextView).length,
    diff: JSON.stringify(diff).length,
    events: JSON.stringify(events).length,
    affordances: JSON.stringify(afford).length,
  };
  lap("view");
  timings.total = Math.round((performance.now() - t0) * 100) / 100;

  const out = {
    seq: newSeq,
    noop,
    events,
    ...(body.full === true ? { state: nextView } : { diff }),
    affordances: afford,
    items,
    ...(sentHint ? { hint: sentHint } : {}),
    bytes,
    timings,
  };
  if (!noop) {
    if (lastMove.size >= LAST_MOVE_MAX) lastMove.delete(lastMove.keys().next().value!);
    lastMove.set(run.id, { seq: newSeq, action: actionKey, body: out });
  }
  const res = NextResponse.json(out);
  res.headers.set(
    "Server-Timing",
    Object.entries(timings)
      .map(([k, v]) => `${k};dur=${v}`)
      .join(", "),
  );
  return res;
}
