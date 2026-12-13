import { requestIsAdmin, requestRunOwnerMinting, type RunOwner } from "@/api/combine/request";
import {
  bundleForRun,
  dailyManifestForRun,
  loadBestLevel,
  loadLifetimeKnown,
  mintSeed,
  newServerGame,
  type ServerMode,
} from "@/combine/server-engine";
import { createRun, getActiveRun, endRun } from "@/combine/run-store";
import { utcDayKey } from "@made-of/core/combine/daily-window";
import { isOpenDay } from "@made-of/core/combine/daily-window";
import { devSeedOverride } from "@/lib/dev-gate";
import { thinView, wantsThinView } from "@/combine/thin-view";
import { cachedBundle, scopeKnownFor } from "@/combine/thin-view-db";
import { upgradeState, type GameState } from "@/combine/engine";
import { SCORE_SEASON } from "@/combine/score-season";
import { startLevels } from "@/combine/missions";

/**
 * Start (or resume) a server-authoritative Combine run. The client
 * calls this when the player picks a mode/theme or opens the page
 * cold. The response carries the run id, seed, and initial state —
 * all authoritative — so the client can hydrate its local reducer.
 *
 * Body: { mode: 'endless'|'daily', theme, dailyKey?, restart? }
 *   Fast mode is retired (T-0582): `mode: 'fast'` answers 400
 *   `{ error: "fast_retired" }`, so stale clients can't start one. The
 *   engine still knows fast, and old fast rows stay readable.
 *   `restart=true` ends any existing active run for the slot and
 *   mints a fresh one. Default behaviour returns the existing run
 *   when present, so a refresh doesn't erase in-flight play.
 *
 * Returns 400 on bad body; 500 on bundle-build errors.
 *
 * `?view=thin` (T-0557, the native app): the same run, answered with the
 * client view (no seed, rng or undo snapshot), its affordances and the
 * items to draw, plus `scoreSeason` for the device's best-score key. A thin
 * client runs no reducer, so it never needs the full state.
 *
 * Both shapes carry the run's `engineVersion` (T-0578), so a client can
 * tell which engine a resumed run expects.
 */
export async function POST(req: Request): Promise<Response> {
  // A guest's first start mints their id; its cookie goes on whatever the
  // answer is, as Next's cookie store did.
  const { owner, setCookie } = await requestRunOwnerMinting(req);
  const res = await start(req, owner);
  if (setCookie) res.headers.append("set-cookie", setCookie);
  return res;
}

async function start(req: Request, owner: RunOwner): Promise<Response> {

  let body: {
    mode?: unknown;
    theme?: unknown;
    dailyKey?: unknown;
    restart?: unknown;
    startLevel?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }

  if (body.mode === "fast") {
    return Response.json(
      { error: "fast_retired", message: "Fast mode has been retired. Play Endless or the Daily." },
      { status: 400 },
    );
  }
  const mode = parseMode(body.mode);
  if (!mode) return Response.json({ error: "invalid mode" }, { status: 400 });
  const theme = typeof body.theme === "string" ? body.theme : null;
  if (!theme) return Response.json({ error: "invalid theme" }, { status: 400 });
  // Daily key: the player's local date (T-0436). It must be "today"
  // somewhere right now, so nobody can start a future (or long-closed)
  // daily. Stale clients that send none get the UTC date, which is always
  // open. Endless/fast must omit it.
  const rawDaily = typeof body.dailyKey === "string" ? body.dailyKey : null;
  if (mode === "daily" && rawDaily && !isOpenDay(rawDaily)) {
    return Response.json({ error: "day_not_open" }, { status: 400 });
  }
  const dailyKey = mode === "daily" ? (rawDaily ?? utcDayKey()) : null;
  const restart = body.restart === true;
  // A head start (T-0723): endless, signed in, a checkpoint the player has
  // reached. Checked here so a client can't skip levels it never played.
  let startLevel: number | undefined;
  if (body.startLevel != null && body.startLevel !== 1) {
    const want = body.startLevel;
    if (mode !== "endless" || typeof want !== "number" || !Number.isInteger(want) || want < 1) {
      return Response.json({ error: "invalid startLevel" }, { status: 400 });
    }
    if (owner.kind !== "user" || !startLevels(await loadBestLevel(owner.id, theme)).includes(want)) {
      return Response.json({ error: "start_level_locked", message: "You haven't reached that level yet." }, { status: 403 });
    }
    startLevel = want;
  }

  // Resume path: an active run already exists for this slot.
  const existing = await getActiveRun(owner, mode, theme, dailyKey);
  const thin = wantsThinView(req);
  if (existing && !restart) {
    if (thin) {
      let resumedBundle;
      try {
        resumedBundle = await cachedBundle(mode, theme, dailyKey);
      } catch (err) {
        console.error("[runs/start] bundle build failed:", err);
        return Response.json({ error: "bundle unavailable" }, { status: 500 });
      }
      return Response.json({
        runId: existing.id,
        eventCount: existing.eventCount,
        epoch: existing.epoch,
        startedAt: existing.startedAt?.toISOString() ?? null,
        resumed: true,
        engineVersion: existing.engineVersion,
        ...thinView(
          resumedBundle,
          upgradeState(existing.stateJson as unknown as GameState),
          await scopeKnownFor(owner.kind === "user" ? owner.id : null, dailyKey).catch(() => []),
        ),
        scoreSeason: SCORE_SEASON,
      });
    }
    return Response.json({
      runId: existing.id,
      seed: existing.seed,
      state: existing.stateJson,
      eventCount: existing.eventCount,
      epoch: existing.epoch,
      startedAt: existing.startedAt?.toISOString() ?? null,
      resumed: true,
      engineVersion: existing.engineVersion,
    });
  }
  if (existing && restart) {
    await endRun(existing.id);
  }

  // Mint + build a fresh run.
  let bundle;
  try {
    bundle = await bundleForRun(mode, theme, dailyKey);
  } catch (err) {
    console.error("[runs/start] bundle build failed:", err);
    return Response.json({ error: "bundle unavailable" }, { status: 500 });
  }
  // Dailies always use the day's seed. Otherwise a dev-only header can pin
  // the seed so tests and screenshot baselines get the same board (T-0500);
  // it is ignored outside dev (see src/lib/dev-gate.ts).
  const seed = (mode !== "daily" ? devSeedOverride(req) : null) ?? mintSeed(mode, dailyKey);
  // Manifest is the daily win condition (T-0241). Null for endless/fast.
  // Empty list = daily without a solver-filled manifest (T-0242
  // interlude); the engine coerces that to null so the win check
  // doesn't fire on a zero-length list. `partnerBias` (T-0245) comes
  // from the same payload's config.
  const manifestInfo = await dailyManifestForRun(theme, dailyKey);
  // T-0329: refuse daily runs whose payload has no manifest items. UI
  // greys out the entry; this is the defensive gate for stale clients /
  // direct POSTs. Endless/fast skip this (manifestInfo is null anyway).
  if (mode === "daily" && manifestInfo && manifestInfo.manifest.length === 0) {
    return Response.json(
      { error: "daily unavailable", reason: "empty_manifest" },
      { status: 409 },
    );
  }
  // T-0457: the novelty dealer needs the player's endless collection.
  const lifetimeKnown =
    mode === "endless" && owner.kind === "user" ? await loadLifetimeKnown(owner.id) : [];
  const state = newServerGame({
    mode,
    theme,
    dailyKey,
    seed,
    bundle,
    manifest: manifestInfo?.manifest ?? null,
    manifestPartnerBias: manifestInfo?.partnerBias ?? null,
    bonus: manifestInfo?.bonus ?? null,
    lifetimeKnown,
    startLevel,
  });

  // Admin flag shadows onto the row via the state field; non-admin
  // clients can't flip it mid-run because checkpoint replay rejects
  // debug actions unless the request itself is from an admin.
  const admin = await requestIsAdmin(req);
  if (admin) state.debug = false; // start clean; admin toggles in-session

  const row = await createRun({
    owner,
    mode,
    theme,
    dailyKey,
    seed,
    state,
  });

  if (thin) {
    return Response.json({
      runId: row.id,
      eventCount: row.eventCount,
      epoch: row.epoch,
      startedAt: row.startedAt?.toISOString() ?? null,
      resumed: false,
      engineVersion: row.engineVersion,
      ...thinView(bundle, state, await scopeKnownFor(owner.kind === "user" ? owner.id : null, dailyKey).catch(() => [])),
      scoreSeason: SCORE_SEASON,
    });
  }
  return Response.json({
    runId: row.id,
    seed: row.seed,
    state: row.stateJson,
    eventCount: row.eventCount,
    epoch: row.epoch,
    startedAt: row.startedAt?.toISOString() ?? null,
    resumed: false,
    engineVersion: row.engineVersion,
  });
}

function parseMode(v: unknown): ServerMode | null {
  if (v === "endless" || v === "daily") return v;
  return null;
}
