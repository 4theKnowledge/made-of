import { performance } from "node:perf_hooks";
import { requestIsAdmin, requestRunOwner, requestUserId, type RunOwner } from "@/api/combine/request";
import { devHooksAllowed } from "@/lib/dev-gate";
import { limiters, visitorKey, withRateLimit } from "@/api/rate-limit";
import {
  bundleForRun,
  isEngineVersionCurrent,
  validateActionShape,
  type ServerMode,
} from "@/combine/server-engine";
import { affordances, catalog, itemIds, thinView, thinClientView } from "@/combine/thin-view";
import { knownBefore, scopeKnownFor } from "@/combine/thin-view-db";
import { bundleForStoredRun } from "@/combine/bundle-pin";
import { SCORE_SEASON } from "@/combine/score-season";
import { getRunForOwner, saveRunMove } from "@/combine/run-store";
import { writeDiscoveriesFromState } from "@/combine/discoveries-writer";
import { reduce, upgradeState, type Action, type Event, type GameState } from "@/combine/engine";
import { diffViews } from "@made-of/core/combine/move-view";
import { findHint, type HintResult } from "@/combine/hint";
import type { ThemeBundle } from "@/combine/types";
import { predictDiff, predictKit, redactState } from "@made-of/core/combine/engine/kit";

/**
 * One Combine move, applied on the server (T-0528; the app's board since
 * T-0547, open to real callers since T-0586). The owner is the signed-in
 * user or the guest cookie, exactly as for the web's runs; another owner's
 * run is a 404. POST is rate-limited per owner + IP (`combineMoveBurst`,
 * `combineMove`). The answer is the thin client view (D14): no seed, RNG,
 * recipes or names of things the player hasn't found. Test hooks stay
 * dev-only (`devHooksAllowed`): `x-move-bundle-cache: 0` to time an
 * uncached bundle build. The web client doesn't use this route.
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
 *
 * T-0647, device prediction (opt-in, `?predict=1` on GET, `predict: true`
 * in the POST body): the answer also carries the run's state with the rng
 * blinded (`pstate` on GET, `pdiff` against the last one on POST) and the
 * "kit": the recipes within reach of the tiles in play and the items they
 * name (whole on GET, what's new on POST). The app predicts moves from
 * those and adopts each answer; the seed, the deals and every random
 * choice stay here. See packages/core/src/combine/engine/kit.ts.
 */

/** Last answered move per run, so a retried request gets the same answer
 *  without reapplying. In-process only: fine for a single instance spike.
 *  Kept on globalThis so a dev-server module reload doesn't drop it. */
type LastMove = Map<string, { seq: number; action: string; body: unknown }>;
const g = globalThis as unknown as { __combineLastMove?: LastMove };
const lastMove: LastMove = (g.__combineLastMove ??= new Map());
const LAST_MOVE_MAX = 5000;

/** The run's bundle: the one it was pinned to at start (T-0767), or the
 *  live one for an older run. Dev only: `x-move-bundle-cache: 0` builds
 *  the live bundle afresh, to time the build. */
function bundleFor(
  req: Request,
  run: { mode: string; theme: string; dailyKey: string | null; bundleKey: string | null },
): Promise<ThemeBundle> {
  const fresh = req.headers.get("x-move-bundle-cache") === "0" && devHooksAllowed(req);
  if (fresh) return bundleForRun(run.mode as ServerMode, run.theme, run.dailyKey || null);
  return bundleForStoredRun(run);
}

/** Both move buckets, keyed on the owner and the caller's IP. */
async function moveLimited(req: Request, owner: RunOwner): Promise<Response | null> {
  const key = `${owner.kind}:${owner.id}:${visitorKey(req)}`;
  const burst = await withRateLimit(req, limiters.combineMoveBurst, key, () => null);
  if (burst instanceof Response) return burst;
  const minute = await withRateLimit(req, limiters.combineMove, key, () => null);
  return minute instanceof Response ? minute : null;
}

async function ownerFor(req: Request): Promise<{ owner: RunOwner | null; admin: boolean; userId: string | null }> {
  const [owner, admin, userId] = await Promise.all([requestRunOwner(req), requestIsAdmin(req), requestUserId(req)]);
  return { owner, admin, userId };
}

/** The run's current client view, for a thin client to draw from. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { owner } = await ownerFor(req);
  if (!owner) return Response.json({ error: "no identity" }, { status: 401 });
  const { id } = await params;
  const run = await getRunForOwner(id, owner);
  if (!run) return Response.json({ error: "run not found" }, { status: 404 });
  if (run.status !== "active") {
    return Response.json({ error: "run not active", status: run.status, epoch: run.epoch }, { status: 409 });
  }
  if (!isEngineVersionCurrent(run.engineVersion)) {
    return Response.json({ error: "engine version mismatch", engineVersionMismatch: true }, { status: 409 });
  }
  let bundle: ThemeBundle;
  try {
    bundle = await bundleFor(req, run);
  } catch (err) {
    console.error("[runs/move] bundle build failed:", err);
    return Response.json({ error: "bundle unavailable" }, { status: 500 });
  }
  const state = upgradeState(run.stateJson as unknown as GameState);
  const scopeKnown = await scopeKnownFor(owner.kind === "user" ? owner.id : null, run.dailyKey || null).catch(() => []);
  const predict = new URL(req.url).searchParams.get("predict") === "1";
  return Response.json({
    seq: run.eventCount,
    ...thinView(bundle, state, scopeKnown),
    startedAt: run.startedAt?.toISOString() ?? null,
    scoreSeason: SCORE_SEASON,
    ...(predict ? { pstate: redactState(state), kit: predictKit(bundle, state), scopeKnown, theme: bundle.theme } : {}),
  });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const t0 = performance.now();
  const timings: Record<string, number> = {};
  let mark = t0;
  const lap = (name: string) => {
    const now = performance.now();
    timings[name] = Math.round((now - mark) * 100) / 100;
    mark = now;
  };

  const { owner, admin, userId } = await ownerFor(req);
  if (!owner) return Response.json({ error: "no identity" }, { status: 401 });
  const limited = await moveLimited(req, owner);
  if (limited) return limited;
  lap("auth");

  const { id } = await params;
  let body: { seq?: unknown; action?: unknown; full?: unknown; predict?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  const seq = typeof body.seq === "number" && Number.isInteger(body.seq) ? body.seq : null;
  if (seq === null || seq < 1) return Response.json({ error: "invalid seq" }, { status: 400 });
  if (!validateActionShape(body.action)) return Response.json({ error: "invalid action" }, { status: 400 });
  const action = body.action as Action;
  const actionKey = JSON.stringify(action);
  if (action.type.startsWith("debug-") && !admin) {
    return Response.json({ error: `debug action rejected: ${action.type}` }, { status: 422 });
  }

  const run = await getRunForOwner(id, owner);
  lap("load");
  if (!run) return Response.json({ error: "run not found" }, { status: 404 });
  if (run.status !== "active") {
    return Response.json({ error: "run not active", status: run.status, epoch: run.epoch }, { status: 409 });
  }
  if (!isEngineVersionCurrent(run.engineVersion)) {
    return Response.json({ error: "engine version mismatch", engineVersionMismatch: true }, { status: 409 });
  }
  const prev = upgradeState(run.stateJson as unknown as GameState);

  if (seq === run.eventCount) {
    const last = lastMove.get(run.id);
    if (last && last.seq === seq && last.action === actionKey) {
      return Response.json({ ...(last.body as object), replayed: true });
    }
  }
  if (seq !== run.eventCount + 1) {
    return Response.json(
      { error: "seq mismatch", expected: run.eventCount + 1, state: thinClientView(prev) },
      { status: 409 },
    );
  }

  let bundle: ThemeBundle;
  try {
    bundle = await bundleFor(req, run);
  } catch (err) {
    console.error("[runs/move] bundle build failed:", err);
    return Response.json({ error: "bundle unavailable" }, { status: 500 });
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
      return Response.json({ error: "seq raced" }, { status: 409 });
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

  // A daily run's own collection, for what the picker and glow may name (T-0617).
  const scopeKnown = await scopeKnownFor(userId, run.dailyKey || null).catch(() => [] as string[]);
  const prevView = thinClientView(prev, scopeKnown);
  const nextView = thinClientView(result.state, scopeKnown);
  const diff = diffViews(prevView, nextView);
  const afford = affordances(bundle, result.state, scopeKnown);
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
    ...(body.predict === true
      ? {
          pdiff: noop ? { set: {}, unset: [] } : predictDiff(prev, result.state),
          kit: noop ? { recipes: [], items: [], tools: [], terminal: [] } : predictKit(bundle, result.state, prev),
        }
      : {}),
    bytes,
    timings,
  };
  if (!noop) {
    if (lastMove.size >= LAST_MOVE_MAX) lastMove.delete(lastMove.keys().next().value!);
    lastMove.set(run.id, { seq: newSeq, action: actionKey, body: out });
  }
  const res = Response.json(out);
  res.headers.set(
    "Server-Timing",
    Object.entries(timings)
      .map(([k, v]) => `${k};dur=${v}`)
      .join(", "),
  );
  return res;
}
