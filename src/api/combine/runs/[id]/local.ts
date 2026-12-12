import { requestRunOwner } from "@/api/combine/request";
import { bundleForRun, isEngineVersionCurrent, type ServerMode } from "@/combine/server-engine";
import { cachedBundle, scopeKnownFor } from "@/combine/thin-view-db";
import { SCORE_SEASON } from "@/combine/score-season";
import { getRunForOwner } from "@/combine/run-store";
import { ENGINE_VERSION, upgradeState, type GameState } from "@/combine/engine";
import { serialiseBundle, type SerialisedBundle } from "@/combine/serialise";
import { fingerprint } from "@made-of/core/combine/engine/fingerprint";
import type { ThemeBundle } from "@/combine/types";

/**
 * A run for a client that plays it on the device (T-0645; supersedes D14
 * for the app). The answer is the run's whole engine state (seed and rng
 * included) and its theme bundle (recipes included), so the client applies
 * moves with the same reducer the server uses and shows them at once. The
 * client then sends its moves in batches to `/runs/[id]/moves`, where the
 * server replays them from its own stored state and stays the record of
 * the run: scores, discoveries and leaderboards come from the server's
 * replay, never from the client's.
 *
 * GET ?have=<bundleKey>: the bundle is left out when the client already
 * holds the one with that key (a resumed run, a second run on the same
 * theme and snapshot).
 *
 * Owner-checked like `/move`; another owner's run is a 404, an ended run
 * a 409, and a run on an older engine a 409 with `engineVersionMismatch`.
 */

/** Each bundle's wire form and key, built once per bundle object (the
 *  bundle cache holds one per snapshot, mode, theme and day). */
const wire = new WeakMap<ThemeBundle, { bundle: SerialisedBundle; key: string }>();

function wireOf(bundle: ThemeBundle) {
  let w = wire.get(bundle);
  if (!w) {
    const s = serialiseBundle(bundle);
    w = { bundle: s, key: fingerprint(JSON.stringify(s)) };
    wire.set(bundle, w);
  }
  return w;
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const owner = await requestRunOwner(req);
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
    bundle = await cachedBundle(run.mode as ServerMode, run.theme, run.dailyKey || null);
  } catch (err) {
    console.error("[runs/local] bundle build failed:", err);
    // A cold cache that failed once: try a direct build before giving up.
    try {
      bundle = await bundleForRun(run.mode as ServerMode, run.theme, run.dailyKey || null);
    } catch {
      return Response.json({ error: "bundle unavailable" }, { status: 500 });
    }
  }
  const state = upgradeState(run.stateJson as unknown as GameState);
  const scopeKnown = await scopeKnownFor(owner.kind === "user" ? owner.id : null, run.dailyKey || null).catch(() => [] as string[]);
  const w = wireOf(bundle);
  const have = new URL(req.url).searchParams.get("have");
  return Response.json({
    seq: run.eventCount,
    engineVersion: ENGINE_VERSION,
    state,
    scopeKnown,
    bundleKey: w.key,
    ...(have === w.key ? {} : { bundle: w.bundle }),
    startedAt: run.startedAt?.toISOString() ?? null,
    scoreSeason: SCORE_SEASON,
  });
}
