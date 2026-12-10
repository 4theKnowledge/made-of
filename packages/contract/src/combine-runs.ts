/**
 * Combine run contract (server-authoritative runs, T-0175). The client runs
 * the same pure reducer locally and ships its action log; the server replays
 * every batch against the stored state and is the only writer of scores,
 * discoveries and `progress` rows.
 *
 * What the client is trusted with, by design
 * - The run's full `GameState`, including the RNG state (`rng`), the seed,
 *   and for dailies the core list (`manifest`) and bonus row (`bonus`): the
 *   board shows the daily's targets on its preview sheet, and the local
 *   reducer needs the seed and RNG to deal the same tiles the server will.
 *   The daily's "answer" (the recipes that make each target) is in the
 *   theme bundle the page ships, not in these responses.
 * - So the run state is typed loosely (`z.looseObject`) past the fields the
 *   client reads; its inner shape is the engine's business, pinned by the
 *   recorded-run fixtures (T-0499), not here.
 *
 * What the contract pins
 * - Every envelope is strict: a new field on a run response is a decision.
 * - Runs are owner-scoped. Another player's run id answers 404, never 401
 *   or 403, so ids can't be probed for existence.
 * - Writes to a run whose stored ENGINE_VERSION isn't the running one 409
 *   with `engineVersionMismatch: true` (checkpoint, and finish when the run
 *   isn't over). A finish on a run whose stored state is already over is
 *   rescued instead (T-0315): `rescued: "engine-version" | "event-count"`.
 * - `/runs/start` stamps the current ENGINE_VERSION on the row (not on the
 *   response; see the test file).
 *
 * Error bodies are typed below for the 409 reconcile paths, because the
 * client branches on them (`parseReconcile` in src/combine/useCombineRun.ts).
 */

import { z } from "zod";
import { DayKey, NonNegInt } from "./common";
import type { RouteMap } from "./route";

export const RunId = z.uuid();
export const RunMode = z.enum(["endless", "fast", "daily"]);
/** `Date.toISOString()`. */
export const IsoTime = z.iso.datetime();

/** A tile on the board, tray or hold: an item id, or empty. */
const Slot = z.string().min(1).nullable();

/**
 * The serialised run state. Loose on purpose: the fields listed are the ones
 * the client and the leaderboard read; the rest (dealer bookkeeping, mission
 * clock, crumble counters, ...) belongs to the engine.
 */
export const RunState = z.looseObject({
  theme: z.string().min(1),
  mode: RunMode,
  daily: DayKey.nullable(),
  n: z.number().int().positive(),
  rng: z.unknown(),
  board: z.array(Slot),
  tray: z.array(Slot),
  hold: z.array(Slot),
  score: z.number().nonnegative(),
  made: NonNegInt,
  moves: NonNegInt,
  chapter: NonNegInt,
  found: z.array(z.string()),
  over: z.boolean(),
  manifest: z.array(z.string()).nullable(),
  manifestFound: z.array(z.string()),
  bonus: z.array(z.string()).nullable(),
  bonusFound: z.array(z.string()),
  coreTurns: NonNegInt.nullable(),
});

/** Reducer events, for the UI and audio. Shape is the engine's. */
export const RunEvent = z.looseObject({ type: z.string().min(1) });

const TileSource = z.enum(["tray", "hold"]);
const Cell = NonNegInt;

/**
 * One player action, as `validateActionShape` accepts it. The route only
 * checks `type` today; the per-action fields are what the reducer reads.
 * `debug-*` actions are replay-rejected (422) unless the caller is an admin.
 */
export const RunAction = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("new-game"),
    theme: z.string(),
    mode: RunMode,
    daily: DayKey.nullable(),
    size: z.number().int(),
    seed: z.number().int().optional(),
    manifest: z.array(z.string()).nullable().optional(),
    manifestPartnerBias: z.number().nullable().optional(),
    bonus: z.array(z.string()).nullable().optional(),
  }),
  z.strictObject({ type: z.literal("place"), slot: NonNegInt, cell: Cell, source: TileSource.optional() }),
  z.strictObject({ type: z.literal("drop-on"), slot: NonNegInt, cell: Cell, source: TileSource.optional() }),
  z.strictObject({ type: z.literal("choose"), outputIndex: NonNegInt }),
  z.strictObject({ type: z.literal("cancel-choice") }),
  z.strictObject({ type: z.literal("swap") }),
  z.strictObject({ type: z.literal("clear"), cell: Cell }),
  z.strictObject({ type: z.literal("hint") }),
  z.strictObject({ type: z.literal("move"), from: Cell, to: Cell }),
  z.strictObject({ type: z.literal("promote"), cell: Cell }),
  z.strictObject({ type: z.literal("shore"), cell: Cell }),
  z.strictObject({ type: z.literal("unshore"), cell: Cell }),
  z.strictObject({ type: z.literal("hold"), slot: NonNegInt }),
  z.strictObject({ type: z.literal("pluck-hold"), cell: Cell }),
  z.strictObject({ type: z.literal("pull"), item: z.string().min(1) }),
  z.strictObject({ type: z.literal("wipe-board") }),
  z.strictObject({ type: z.literal("finish") }),
  z.strictObject({ type: z.literal("undo") }),
  z.strictObject({ type: z.literal("debug-toggle") }),
  z.strictObject({ type: z.literal("debug-deal"), slot: NonNegInt, tile: z.string() }),
  z.strictObject({ type: z.literal("debug-set-chapter"), chapter: NonNegInt }),
  z.strictObject({ type: z.literal("debug-toggle-over") }),
]);

/** A batch of actions after `baseEventCount`. Over 100 is a 413. */
const ActionBatch = z.array(RunAction).max(100);

export const RunStart = {
  body: z.strictObject({
    mode: RunMode,
    theme: z.string().min(1),
    /** The player's local day; must be open somewhere (T-0436). Daily only. */
    dailyKey: DayKey.optional(),
    /** End the slot's active run and mint a fresh one. */
    restart: z.boolean().optional(),
  }),
  response: z.strictObject({
    runId: RunId,
    seed: z.number().int(),
    state: RunState,
    eventCount: NonNegInt,
    epoch: z.number().int().positive(),
    startedAt: IsoTime.nullable(),
    /** True when an active run for the slot was returned instead of a new one. */
    resumed: z.boolean(),
  }),
};

export const RunsActive = {
  response: z.strictObject({
    runs: z.array(
      z.strictObject({
        runId: RunId,
        mode: RunMode,
        theme: z.string().min(1),
        dailyKey: DayKey.nullable(),
        seed: z.number().int(),
        state: RunState,
        eventCount: NonNegInt,
        epoch: z.number().int().positive(),
        startedAt: IsoTime.nullable(),
        updatedAt: IsoTime,
      }),
    ),
  }),
};

export const RunsStaleDaily = {
  /** The player's local today; must be open, else UTC today. */
  query: z.object({ today: DayKey.optional() }),
  /** Totals for the "save yesterday's daily?" prompt; never the full state. */
  response: z.strictObject({
    run: z
      .strictObject({
        runId: RunId,
        dailyKey: DayKey,
        theme: z.string().min(1),
        score: z.number().nonnegative(),
        moves: NonNegInt,
        made: NonNegInt,
        manifestFound: NonNegInt,
        manifestSize: NonNegInt,
      })
      .nullable(),
  }),
};

export const RunCheckpoint = {
  body: z.strictObject({ baseEventCount: NonNegInt, actions: ActionBatch }),
  response: z.strictObject({
    state: RunState,
    eventCount: NonNegInt,
    epoch: z.number().int().positive(),
    events: z.array(RunEvent),
    appliedCount: NonNegInt,
  }),
};

/** 409 from /checkpoint. The client reconciles to `state` (or restarts). */
export const CheckpointConflict = z.union([
  z.strictObject({
    error: z.literal("run not active"),
    status: z.enum(["ended", "invalidated"]),
    epoch: z.number().int().positive(),
  }),
  z.strictObject({
    error: z.literal("engine version mismatch"),
    engineVersionMismatch: z.literal(true),
    serverEventCount: NonNegInt,
    state: RunState,
    epoch: z.number().int().positive(),
  }),
  z.strictObject({
    error: z.literal("event count mismatch"),
    serverEventCount: NonNegInt,
    state: RunState,
    epoch: z.number().int().positive(),
  }),
]);

/** 422 from /checkpoint or /finish: an action the replay refused. */
export const ReplayRefused = z.object({ error: z.string(), at: NonNegInt });

export const RunFinish = {
  body: z.strictObject({
    baseEventCount: NonNegInt,
    /** Trailing actions that end the run; may be empty. */
    actions: ActionBatch,
    /** Fallback only: a daily's time comes from the server's `startedAt`. */
    durationMs: NonNegInt.max(24 * 60 * 60 * 1000).optional(),
  }),
  response: z.union([
    /** Replayed to `over` and banked. */
    z.strictObject({
      state: RunState,
      eventCount: NonNegInt,
      events: z.array(RunEvent),
      ended: z.literal(true),
      /** Server-timed for a daily (from start-daily), null otherwise. */
      durationMs: NonNegInt.nullable(),
    }),
    /** T-0315: the stored state was already over; banked from it. */
    z.strictObject({
      state: RunState,
      eventCount: NonNegInt,
      ended: z.literal(true),
      rescued: z.enum(["engine-version", "event-count"]),
    }),
    /** Idempotent repeat on a run that is no longer active. */
    z.strictObject({ state: RunState, eventCount: NonNegInt, alreadyEnded: z.literal(true) }),
  ]),
};

/** 409 from /finish when the stored state isn't over (so nothing to rescue). */
export const FinishConflict = z.union([
  z.strictObject({
    error: z.literal("engine version mismatch"),
    engineVersionMismatch: z.literal(true),
    serverEventCount: NonNegInt,
    state: RunState,
  }),
  z.strictObject({
    error: z.literal("event count mismatch"),
    serverEventCount: NonNegInt,
    state: RunState,
  }),
]);

export const RunFinalizeLegacy = {
  body: z.strictObject({
    /** The client's local state. Accepted for older clients and ignored:
     *  the server banks its own last checkpoint (T-0517). */
    state: z.unknown().optional(),
    durationMs: NonNegInt.optional(),
  }),
  response: z.union([
    z.strictObject({
      finalized: z.literal(true),
      progressWritten: z.boolean(),
      /** The run's stored (old) engine version, stamped on the progress row. */
      engineVersion: z.number().int().positive(),
    }),
    z.strictObject({ alreadyEnded: z.literal(true) }),
  ]),
};

export const RunFinalizeStale = {
  body: z.strictObject({ action: z.enum(["save", "discard"]), today: DayKey.optional() }),
  response: z.union([
    z.strictObject({
      ended: z.literal(true),
      progressWritten: z.boolean(),
      discoveriesWritten: z.boolean(),
      dailyKey: DayKey,
    }),
    z.strictObject({ ended: z.literal(true), progressWritten: z.literal(false) }),
    z.strictObject({ alreadyEnded: z.literal(true) }),
  ]),
};

export const RunStartDaily = {
  response: z.strictObject({ runId: RunId, startedAt: IsoTime.nullable() }),
};

/** One item as a thin client draws it (T-0547): never recipes. */
export const MoveItem = z.strictObject({
  name: z.string().min(1),
  slug: z.string(),
  tier: z.enum(["F", "N", "M", "C", "P", "S"]),
  kind: z.string().min(1),
  symbol: z.string().nullable(),
  tool: z.literal(true).optional(),
});

/**
 * DEV ONLY spike (T-0528): one move applied on the server, for measuring a
 * server-authoritative Combine. 404 unless the dev-hook gates pass
 * (src/lib/dev-gate.ts), so it is never served in production and no client
 * uses it. Loose on purpose: the payload is what the spike measures.
 */
export const RunMove = {
  body: z.strictObject({
    /** The run's event count after this action (stored count + 1). */
    seq: z.number().int().positive(),
    action: RunAction,
    /** Whole client view instead of a diff. */
    full: z.boolean().optional(),
  }),
  response: z.looseObject({
    seq: NonNegInt,
    noop: z.boolean(),
    events: z.array(RunEvent),
    /** Items new to the view since the last move (T-0547). */
    items: z.record(z.string(), MoveItem),
    timings: z.record(z.string(), z.number()),
  }),
};

/** DEV ONLY (T-0547): the run's current client view, for a thin client to
 *  draw after /runs/start. Never the rng, seed or recipes. */
export const RunMoveView = {
  response: z.strictObject({
    seq: NonNegInt,
    /** The client view: the run state minus rng, seed, the undo snapshot
     *  and dealer bookkeeping, plus `canUndo`. */
    state: z.looseObject({ board: z.array(Slot), tray: z.array(Slot), hold: z.array(Slot), canUndo: z.boolean() }),
    affordances: z.strictObject({
      targets: z.record(z.string(), z.record(z.string(), z.looseObject({}))),
      promote: z.array(NonNegInt),
    }),
    /** Every item id in the view, keyed by id. */
    items: z.record(z.string(), MoveItem),
    startedAt: IsoTime.nullable(),
  }),
};

export const combineRunRoutes = {
  "GET /api/combine/runs/[id]/move": {
    auth: "player",
    ...RunMoveView,
    notes:
      "DEV ONLY (T-0547): 404 unless the dev-hook gates pass (x-dev-key). The run's client view (no rng, seed or recipes), seq, affordances and items. 409 on an ended run or stale engine.",
  },
  "POST /api/combine/runs/[id]/move": {
    auth: "player",
    ...RunMove,
    notes:
      "DEV ONLY (T-0528 spike): 404 unless the dev-hook gates pass (x-dev-key). Applies one action server-side; Server-Timing header. 409 on a seq that isn't next (same seq + same action as the last move replays its answer).",
  },
  "POST /api/combine/runs/start": {
    auth: "player",
    ...RunStart,
    notes:
      "Mints the anonymous player cookie when there's no identity, so it never 401s. Resumes the (mode, theme, day) slot's active run unless restart. Dev only: x-dev-seed with x-dev-key pins a non-daily seed. Stamps ENGINE_VERSION on the row. 400 bad body or closed day; 409 { reason: 'empty_manifest' } for a daily without a list.",
  },
  "GET /api/combine/runs/active": {
    auth: "optional",
    ...RunsActive,
    notes: "No identity: { runs: [] } and no cookie set. Stale-engine runs are invalidated on read and left out.",
  },
  "GET /api/combine/runs/stale-daily": {
    auth: "optional",
    ...RunsStaleDaily,
    notes: "Signed-in owners only; anonymous or no identity get { run: null }.",
  },
  "POST /api/combine/runs/[id]/checkpoint": {
    auth: "player",
    ...RunCheckpoint,
    limiter: "combineRun",
    notes:
      "404 for an unknown or someone else's run. 409 CheckpointConflict on ended run, stale engine or base mismatch. 413 over 100 actions. 422 ReplayRefused.",
  },
  "POST /api/combine/runs/[id]/finish": {
    auth: "player",
    ...RunFinish,
    limiter: "combineRun",
    notes:
      "Writes the progress row (signed in only) from server-replayed totals. 409 FinishConflict; 422 when the replay doesn't end the run.",
  },
  "POST /api/combine/runs/[id]/finalize-legacy": {
    auth: "player",
    ...RunFinalizeLegacy,
    limiter: "combineRun",
    notes: "Stale-engine runs only (400 for a current one). Banks the last server checkpoint, never the client's claimed state.",
  },
  "POST /api/combine/runs/[id]/finalize-stale": {
    auth: "player",
    ...RunFinalizeStale,
    limiter: "combineRun",
    notes: "Prior-day daily runs only (400 otherwise). Save banks the stored state on the run's own day.",
  },
  "POST /api/combine/runs/[id]/start-daily": {
    auth: "player",
    ...RunStartDaily,
    limiter: "combineRun",
    notes: "Stamps startedAt once (idempotent). No body.",
  },
} satisfies RouteMap;
