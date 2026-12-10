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
import { affordances, catalog, itemIds, thinView, thinClientView } from "@/combine/thin-view";
import { cachedBundle, knownBefore } from "@/combine/thin-view-db";
import { SCORE_SEASON } from "@/combine/score-season";
import { getRunForOwner, saveRunMove } from "@/combine/run-store";
import { writeDiscoveriesFromState } from "@/combine/discoveries-writer";
import { reduce, upgradeState, type Action, type Event, type GameState } from "@/combine/engine";
import { diffViews } from "@made-of/core/combine/move-view";
import { findHint, type HintResult } from "@/combine/hint";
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
  return NextResponse.json({
    seq: run.eventCount,
    ...thinView(bundle, state),
    startedAt: run.startedAt?.toISOString() ?? null,
    scoreSeason: SCORE_SEASON,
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
      { error: "seq mismatch", expected: run.eventCount + 1, state: thinClientView(prev) },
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

  // The discovery card (T-0557): the web shows it only for a first-ever
  // find in the run's scope, with the item's fact. A thin client has no
  // collection or facts, so the answer says which finds are first-ever
  // (read before this move's write) and carries their facts.
  const discoveries: Record<string, { firstLifetime: boolean; fact: string | null }> = {};
  const found = events.flatMap((e) => (e.type === "discovery" ? [e.out] : []));
  if (found.length) {
    const before = noop ? new Set<string>() : await knownBefore(userId, run.dailyKey || null, found).catch(() => new Set<string>());
    for (const out of found) {
      discoveries[out] = { firstLifetime: !before.has(out), fact: bundle.items.get(out)?.fact || null };
    }
  }
  if (userId && events.some((e) => e.type === "discovery")) {
    try {
      await writeDiscoveriesFromState(userId, result.state);
    } catch (err) {
      console.error("[runs/move] discovery write failed:", err);
    }
  }
  lap("disc");

  const prevView = thinClientView(prev);
  const nextView = thinClientView(result.state);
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
    ...(found.length ? { discoveries } : {}),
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
