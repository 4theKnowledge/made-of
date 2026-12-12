import { requestIsAdmin, requestRunOwner, requestUserId, type RunOwner } from "@/api/combine/request";
import { limiters, visitorKey, withRateLimit } from "@/api/rate-limit";
import { isEngineVersionCurrent, validateActionShape, type ServerMode } from "@/combine/server-engine";
import { cachedBundle } from "@/combine/thin-view-db";
import { getRunForOwner, saveRunMove } from "@/combine/run-store";
import { writeDiscoveriesFromState } from "@/combine/discoveries-writer";
import { reduce, upgradeState, type Action, type GameState } from "@/combine/engine";
import { runStateHash } from "@made-of/core/combine/engine/fingerprint";
import type { ThemeBundle } from "@/combine/types";

/**
 * Deprecated (T-0647): only phones still on the T-0645 app update send
 * this; current apps predict with `/move { predict: true }` (see
 * docs/runbooks/12_12_2026-COMBINE-PREDICTION.md). Remove once none do.
 *
 * A batch of moves a client already played on the device (T-0645). The server replays them with its own reducer from
 * its own stored state, saves once, and answers with the new seq and its
 * state's fingerprint. The client's claimed `hash` is only compared: if it
 * differs (a bundle reloaded between load and move, a client on another
 * engine), the answer says `diverged` and carries the server's state for
 * the client to adopt. The client's state never replaces the server's.
 *
 * Body: { from, actions, hash? }
 *   from     the run's stored seq the batch starts from.
 *   actions  up to MAX_BATCH engine actions, in order. Moves the reducer
 *            refuses (same state back, or only a "nope") are skipped and
 *            don't use up the seq, exactly as `/move` treats them.
 *   hash     the client's runStateHash after the batch.
 *
 * A retried batch (same `from` and actions, after the first one landed)
 * gets the first one's answer. Any other `from` than the stored seq is a
 * 409 carrying the expected seq.
 */

const MAX_BATCH = 64;

type LastBatch = Map<string, { from: number; key: string; body: unknown }>;
const g = globalThis as unknown as { __combineLastBatch?: LastBatch };
const lastBatch: LastBatch = (g.__combineLastBatch ??= new Map());
const LAST_BATCH_MAX = 5000;

async function limited(req: Request, owner: RunOwner): Promise<Response | null> {
  const key = `${owner.kind}:${owner.id}:${visitorKey(req)}`;
  const burst = await withRateLimit(req, limiters.combineMoveBurst, key, () => null);
  if (burst instanceof Response) return burst;
  const minute = await withRateLimit(req, limiters.combineMove, key, () => null);
  return minute instanceof Response ? minute : null;
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const [owner, admin, userId] = await Promise.all([requestRunOwner(req), requestIsAdmin(req), requestUserId(req)]);
  if (!owner) return Response.json({ error: "no identity" }, { status: 401 });
  const tooMany = await limited(req, owner);
  if (tooMany) return tooMany;

  const { id } = await params;
  let body: { from?: unknown; actions?: unknown; hash?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  const from = typeof body.from === "number" && Number.isInteger(body.from) && body.from >= 0 ? body.from : null;
  if (from === null) return Response.json({ error: "invalid from" }, { status: 400 });
  if (!Array.isArray(body.actions) || body.actions.length === 0 || body.actions.length > MAX_BATCH) {
    return Response.json({ error: `actions must be 1..${MAX_BATCH} actions` }, { status: 400 });
  }
  const actions = body.actions as unknown[];
  for (const a of actions) {
    if (!validateActionShape(a)) return Response.json({ error: "invalid action" }, { status: 400 });
    if ((a as Action).type.startsWith("debug-") && !admin) {
      return Response.json({ error: `debug action rejected: ${(a as Action).type}` }, { status: 422 });
    }
  }
  const claimed = typeof body.hash === "string" ? body.hash : null;
  const key = JSON.stringify(actions);

  const run = await getRunForOwner(id, owner);
  if (!run) return Response.json({ error: "run not found" }, { status: 404 });
  if (run.status !== "active") {
    return Response.json({ error: "run not active", status: run.status, epoch: run.epoch }, { status: 409 });
  }
  if (!isEngineVersionCurrent(run.engineVersion)) {
    return Response.json({ error: "engine version mismatch", engineVersionMismatch: true }, { status: 409 });
  }
  if (from !== run.eventCount) {
    const last = lastBatch.get(run.id);
    if (last && last.from === from && last.key === key) {
      return Response.json({ ...(last.body as object), replayed: true });
    }
    return Response.json({ error: "seq mismatch", expected: run.eventCount }, { status: 409 });
  }

  let bundle: ThemeBundle;
  try {
    bundle = await cachedBundle(run.mode as ServerMode, run.theme, run.dailyKey || null);
  } catch (err) {
    console.error("[runs/moves] bundle build failed:", err);
    return Response.json({ error: "bundle unavailable" }, { status: 500 });
  }

  let state = upgradeState(run.stateJson as unknown as GameState);
  let steps = 0;
  let discovered = false;
  for (const a of actions as Action[]) {
    if (state.over) break;
    const result = reduce(state, bundle, a);
    const noop = result.state === state || (result.events.length > 0 && result.events.every((e) => e.type === "nope"));
    if (noop) continue;
    state = result.state;
    steps += 1;
    if (result.events.some((e) => e.type === "discovery")) discovered = true;
  }

  let seq = run.eventCount;
  if (steps > 0) {
    const saved = await saveRunMove(run.id, state, run.eventCount, steps);
    if (!saved) return Response.json({ error: "seq raced" }, { status: 409 });
    seq = saved.eventCount;
  }
  if (userId && discovered) {
    try {
      await writeDiscoveriesFromState(userId, state);
    } catch (err) {
      console.error("[runs/moves] discovery write failed:", err);
    }
  }

  const hash = runStateHash(state);
  const diverged = claimed !== null && claimed !== hash;
  if (diverged) console.warn(`[runs/moves] run ${run.id} diverged at seq ${seq} (${steps} of ${actions.length} applied)`);
  const out = { seq, hash, diverged, over: state.over, ...(diverged ? { state } : {}) };
  if (steps > 0) {
    if (lastBatch.size >= LAST_BATCH_MAX) lastBatch.delete(lastBatch.keys().next().value!);
    lastBatch.set(run.id, { from, key, body: out });
  }
  return Response.json(out);
}
