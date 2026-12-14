/**
 * Combine run routes (T-0498). Runs are driven over HTTP with real actions:
 * placing a tray tile on an empty cell always scores a point, which is all
 * a `finish` needs (score bank), so no bundle or bot is needed here. The
 * engine-version and prior-day cases backdate a run row in the database,
 * which a player can't do through the API (it happens on a deploy that
 * bumps ENGINE_VERSION, or overnight).
 */

import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import { getDb, schema } from "@/db/client";
import { ENGINE_VERSION, reduce, type Action, type GameState } from "@/combine/engine";
import type { ThemeBundle } from "@/combine/types";
import { canonicalJson } from "@made-of/core/combine/engine/fingerprint";
import { applyPredictDiff, kitBundle, mergeKit, sameVisibleEvents, type Kit } from "@made-of/core/combine/engine/kit";
import { BlindRngError } from "@made-of/core/combine/engine/rng";
import { CheckpointConflict, FinishConflict, combineRunRoutes, RunState, StartMode } from "@made-of/contract/combine-runs";
import { cleanup, expectContract, expectError, guest, user, type Client, type Res } from "./harness";
import { makeAdmin } from "./db";
import { AdminActiveRuns } from "@made-of/contract/admin-tools";

type Routes = typeof combineRunRoutes;
type Body<K extends keyof Routes> = z.infer<Routes[K]["response"]>;
type State = z.infer<typeof RunState>;

function parseOrThrow(label: string, schema: z.ZodType, res: Res): unknown {
  const parsed = schema.safeParse(res.json);
  if (!parsed.success) {
    throw new Error(
      `${label} broke its contract:\n${parsed.error.issues
        .slice(0, 12)
        .map((i) => `  ${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("\n")}\nbody: ${res.text.slice(0, 600)}`,
    );
  }
  return parsed.data;
}

const START = "/api/combine/runs/start";
const ACTIVE = "/api/combine/runs/active";
const STALE = "/api/combine/runs/stale-daily";
const ADMIN_ACTIVE = "/api/admin/combine/runs/active";
const at = (id: string, what: string) => `/api/combine/runs/${id}/${what}`;

const utcToday = () => new Date().toISOString().slice(0, 10);
const dayOffset = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/* ---------- fixtures ---------- */

/** Every run id a test made, removed in afterAll: deleting an account
 *  leaves its combine_runs rows behind (no FK), and guest runs never go. */
const runIds = new Set<string>();

/** The web's /runs/start answer (seed and full state), not `?view=thin`'s. */
type FullStart = Extract<Body<"POST /api/combine/runs/start">, { seed: number }>;

async function start(c: Client, body: Record<string, unknown>): Promise<FullStart> {
  const run = expectContract("POST /api/combine/runs/start", await c.post(START, body)) as FullStart;
  runIds.add(run.runId);
  return run;
}

/** A tray tile onto the first empty cell: always legal, always +1 score. */
function place(state: State) {
  const slot = state.tray.findIndex((t) => t != null);
  const cell = state.board.findIndex((t) => t == null);
  expect(slot, "a tile in the tray").toBeGreaterThanOrEqual(0);
  expect(cell, "an empty cell").toBeGreaterThanOrEqual(0);
  return { type: "place" as const, slot, cell };
}

async function checkpoint(c: Client, runId: string, baseEventCount: number, actions: unknown[]) {
  return expectContract(
    "POST /api/combine/runs/[id]/checkpoint",
    await c.post(at(runId, "checkpoint"), { baseEventCount, actions }),
  );
}

/** Start a run and score one point on it. */
async function startScored(c: Client, body: Record<string, unknown>) {
  const run = await start(c, body);
  const cp = await checkpoint(c, run.runId, run.eventCount, [place(run.state)]);
  expect(cp.state.score).toBeGreaterThan(0);
  return { runId: run.runId, state: cp.state, eventCount: cp.eventCount };
}

/** Start a run whose stored state is already over but whose row is still
 *  active: the race /finish's rescue path exists for (T-0315). */
async function startOverButActive(c: Client, body: Record<string, unknown>) {
  const run = await start(c, body);
  const cp = await checkpoint(c, run.runId, 0, [place(run.state), { type: "finish" }]);
  expect(cp.state.over).toBe(true);
  expect((await runRow(run.runId)).status).toBe("active");
  return { runId: run.runId, state: cp.state, eventCount: cp.eventCount };
}

async function runRow(id: string) {
  const [row] = await getDb().select().from(schema.combineRuns).where(eq(schema.combineRuns.id, id));
  return row;
}

/** What a deploy that bumps ENGINE_VERSION does to an in-flight run. */
async function makeStale(id: string) {
  await getDb()
    .update(schema.combineRuns)
    .set({ engineVersion: ENGINE_VERSION - 1 })
    .where(eq(schema.combineRuns.id, id));
}

/** Every helper charge spent, so a score-0 run has no "last chance"
 *  finish (engine `finish`: last chance needs a helper move). */
async function withoutHelpers(id: string) {
  const state = (await runRow(id)).stateJson as Record<string, unknown>;
  const spent = { ...state, mv: 0, swaps: 0, clears: 0, hints: 0, shore: 0, pluck: 0, pulls: 0 };
  await getDb().update(schema.combineRuns).set({ stateJson: spent }).where(eq(schema.combineRuns.id, id));
}

/** What midnight does to a daily run. */
async function backdate(id: string, day: string) {
  await getDb().update(schema.combineRuns).set({ dailyKey: day }).where(eq(schema.combineRuns.id, id));
}

interface CombineStats {
  totalRuns: number;
  totalScoreEver: number;
  bestScoreEver: number;
  legacyBestByTheme: Record<string, unknown>;
}
async function combineStats(c: Client): Promise<CombineStats> {
  const res = await c.get("/api/account/stats");
  expect(res.status, res.text.slice(0, 200)).toBe(200);
  return (res.json as { combine: CombineStats }).combine;
}

/** One request per [id] route with a body each would accept. */
const idRoutes = (id: string): Array<[string, unknown]> => [
  [at(id, "checkpoint"), { baseEventCount: 0, actions: [] }],
  [at(id, "finish"), { baseEventCount: 0, actions: [] }],
  [at(id, "start-daily"), {}],
  [at(id, "finalize-legacy"), { state: { score: 0, made: 0, moves: 0, chapter: 0, found: [] } }],
  [at(id, "finalize-stale"), { action: "discard" }],
  [at(id, "moves"), { from: 0, actions: [{ type: "swap" }] }],
];

afterAll(async () => {
  await cleanup();
  if (runIds.size) await getDb().delete(schema.combineRuns).where(inArray(schema.combineRuns.id, [...runIds]));
});

/* ---------- start ---------- */

describe("POST /api/combine/runs/start", () => {
  it("guest: mints the player cookie and a fresh run on the current engine", async () => {
    const c = guest();
    const res = await c.post(START, { mode: "endless", theme: "everything" });
    expect(res.headers.getSetCookie().some((l) => l.startsWith("madeof_anon="))).toBe(true);
    const run = expectContract("POST /api/combine/runs/start", res);
    runIds.add(run.runId);
    expect(run).toMatchObject({ resumed: false, eventCount: 0, epoch: 1, startedAt: null });
    expect(run.state).toMatchObject({ mode: "endless", theme: "everything", daily: null, manifest: null, over: false, score: 0 });
    // The engine version is stamped on the row, not sent: replay checks it.
    expect((await runRow(run.runId)).engineVersion).toBe(ENGINE_VERSION);
  });

  it("resumes the slot's active run, with its progress; restart ends it", async () => {
    const c = guest();
    const first = await startScored(c, { mode: "endless", theme: "everything" });
    const again = await start(c, { mode: "endless", theme: "everything" });
    expect(again).toMatchObject({ runId: first.runId, resumed: true, eventCount: 1 });
    expect(again.state.moves).toBe(1);

    const fresh = await start(c, { mode: "endless", theme: "everything", restart: true });
    expect(fresh.runId).not.toBe(first.runId);
    expect(fresh).toMatchObject({ resumed: false, eventCount: 0 });
    const old = await c.post(at(first.runId, "checkpoint"), { baseEventCount: 1, actions: [] });
    expectError(old, 409);
    expect(parseOrThrow("409", CheckpointConflict, old)).toMatchObject({ error: "run not active", status: "ended" });
  });

  it("refuses bad bodies and days that aren't open", async () => {
    const c = guest();
    expectError(await c.post(START, "{not json"), 400);
    expectError(await c.post(START, { mode: "nope", theme: "everything" }), 400);
    expectError(await c.post(START, { mode: "endless" }), 400);
    expectError(await c.post(START, { mode: "endless", theme: 7 }), 400);
    expectError(await c.post(START, { mode: "daily", theme: "everything", dailyKey: dayOffset(3) }), 400);
    expectError(await c.post(START, { mode: "daily", theme: "everything", dailyKey: dayOffset(-3) }), 400);
    expectError(await c.post(START, { mode: "daily", theme: "everything", dailyKey: "x" }), 400);
  });

  it("a head start only to a level the player has reached (T-0723)", async () => {
    // Signed out: no history, so no head start.
    const anon = await guest().post(START, { mode: "endless", theme: "everything", startLevel: 5 });
    expectError(anon, 403);
    expect(JSON.parse(anon.text)).toMatchObject({ error: "start_level_locked" });
    const c = await user("runs-head-start");
    expectError(await c.post(START, { mode: "endless", theme: "everything", startLevel: 5 }), 403);
    expectError(await c.post(START, { mode: "daily", theme: "everything", dailyKey: utcToday(), startLevel: 5 }), 400);
    // A finished missions game that reached level 12 opens levels 5 and 10.
    const [u] = await getDb().select({ id: schema.authUser.id }).from(schema.authUser).where(eq(schema.authUser.email, c.email!));
    await getDb().insert(schema.progress).values({
      id: randomUUID(),
      userId: u.id,
      kind: "combine",
      ref: "everything",
      result: { score: 1000, made: 10, chapter: 11, mode: "endless", scoreSeason: 2 },
    });
    expectError(await c.post(START, { mode: "endless", theme: "everything", startLevel: 7 }), 403);
    expectError(await c.post(START, { mode: "endless", theme: "everything", startLevel: 15 }), 403);
    const run = await start(c, { mode: "endless", theme: "everything", startLevel: 10, restart: true });
    expect(run.state).toMatchObject({ chapter: 9, startLevel: 10, score: 0 });
  });

  it("fast is gone: a 400, no run made (T-0582, T-0748)", async () => {
    const c = guest();
    const res = await c.post(START, { mode: "fast", theme: "everything" });
    expectError(res, 400);
    expect(StartMode.options).not.toContain("fast");
    // Nothing was minted for the slot: the player's run list stays empty.
    expect(expectContract("GET /api/combine/runs/active", await c.get(ACTIVE)).runs).toEqual([]);
  });

  it("409 for a daily with no list", async () => {
    const res = await guest().post(START, { mode: "daily", theme: "contract-no-such-theme", dailyKey: utcToday() });
    expectError(res, 409);
    expect(res.json).toEqual({ error: "daily unavailable", reason: "empty_manifest" });
  });

  it("daily: every player gets the same deal and list; the list ships (the board shows it)", async () => {
    const a = await start(await user("runs-daily-a"), { mode: "daily", theme: "everything", dailyKey: utcToday() });
    const b = await start(guest(), { mode: "daily", theme: "everything", dailyKey: utcToday() });
    expect(a.seed).toBe(b.seed);
    expect(a.state.daily).toBe(utcToday());
    expect(a.state.manifest?.length).toBeGreaterThan(0);
    expect(a.state.manifest).toEqual(b.state.manifest);
    expect(a.state.bonus).toEqual(b.state.bonus);
    expect(a.state.manifestFound).toEqual([]);
    expect(a.state.coreTurns).toBeNull();
  });

  // Bug: the slot is (owner, mode, day), not theme, so asking for an
  // endless Everyday run hands back the player's endless Everything run
  // (resumed: true). CombineBoard's theme switch adopts that run id but
  // keeps its local Everyday board, so later checkpoints replay Everyday
  // moves onto the stored Everything game without a 409.
  it("dev seed override: x-dev-seed pins the board only with the dev key (T-0500)", async () => {
    const key = process.env.DEV_LOGIN_KEY ?? "";
    const body = { mode: "endless", theme: "everything" };
    const pinned = async (headers: Record<string, string>) => {
      const res = await guest().post(START, body, headers);
      const run = expectContract("POST /api/combine/runs/start", res) as FullStart;
      runIds.add(run.runId);
      return run;
    };
    const a = await pinned({ "x-dev-key": key, "x-dev-seed": "424242" });
    const b = await pinned({ "x-dev-key": key, "x-dev-seed": "424242" });
    expect(a.seed).toBe(424242);
    expect(b.state).toEqual(a.state);
    // Without the key the header is ignored.
    expect((await pinned({ "x-dev-seed": "424242" })).seed).not.toBe(424242);
  });

  it("each theme keeps its own run (T-0515)", async () => {
    const c = guest();
    const first = await startScored(c, { mode: "endless", theme: "everything" });
    const other = await start(c, { mode: "endless", theme: "everyday" });
    expect(other.resumed).toBe(false);
    expect(other.runId).not.toBe(first.runId);
    expect(other.state.theme).toBe("everyday");
    // Going back resumes the first theme's run where it was.
    const back = await start(c, { mode: "endless", theme: "everything" });
    expect(back).toMatchObject({ runId: first.runId, resumed: true, eventCount: first.eventCount });
    expect(back.state.theme).toBe("everything");
  });

  // Bug: any theme string makes a run (empty board, nothing to deal) and
  // is stored on the row; it should be refused.
  it.fails("T-0516: start refuses a theme that doesn't exist", async () => {
    const res = await guest().post(START, { mode: "endless", theme: `contract-nope-${randomUUID().slice(0, 6)}` });
    const runId = (res.json as { runId?: string })?.runId;
    if (runId) runIds.add(runId);
    expect([400, 404]).toContain(res.status);
  });
});

/* ---------- active ---------- */

describe("GET /api/combine/runs/active", () => {
  it("no identity: an empty list and no cookie", async () => {
    const res = await guest().get(ACTIVE);
    expect(expectContract("GET /api/combine/runs/active", res)).toEqual({ runs: [] });
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("lists the owner's runs and nobody else's", async () => {
    const a = guest();
    const run = await startScored(a, { mode: "endless", theme: "everything" });
    const mine = expectContract("GET /api/combine/runs/active", await a.get(ACTIVE));
    const row = mine.runs.find((r) => r.runId === run.runId);
    expect(row).toMatchObject({ mode: "endless", theme: "everything", dailyKey: null, eventCount: 1 });

    const b = guest();
    await start(b, { mode: "endless", theme: "everything" });
    const theirs = expectContract("GET /api/combine/runs/active", await b.get(ACTIVE));
    expect(theirs.runs.map((r) => r.runId)).not.toContain(run.runId);
  });

  it("drops and invalidates a run left on an old engine (T-0316, lazy on read)", async () => {
    const c = guest();
    const run = await start(c, { mode: "endless", theme: "everything" });
    await makeStale(run.runId);
    const list = expectContract("GET /api/combine/runs/active", await c.get(ACTIVE));
    expect(list.runs.map((r) => r.runId)).not.toContain(run.runId);
    expect((await runRow(run.runId)).status).toBe("invalidated");
    // The slot is free again.
    const next = await start(c, { mode: "endless", theme: "everything" });
    expect(next.resumed).toBe(false);
  });
});

/* ---------- isolation ---------- */

describe("runs are their owner's", () => {
  let owner: Client;
  let runId: string;

  beforeAll(async () => {
    owner = await user("runs-owner");
    runId = (await startScored(owner, { mode: "daily", theme: "everything", dailyKey: utcToday() })).runId;
  });

  it("no identity: 401 on every run route", async () => {
    for (const [path, body] of idRoutes(runId)) expectError(await guest().post(path, body), 401);
  });

  it("another player (signed in or guest) gets 404 and changes nothing", async () => {
    const intruder = await user("runs-intruder");
    const anon = guest();
    await start(anon, { mode: "endless", theme: "everything" }); // has a player cookie now
    const before = await runRow(runId);
    for (const c of [intruder, anon]) {
      for (const [path, body] of idRoutes(runId)) expectError(await c.post(path, body), 404);
      const list = expectContract("GET /api/combine/runs/active", await c.get(ACTIVE));
      expect(list.runs.map((r) => r.runId)).not.toContain(runId);
    }
    const after = await runRow(runId);
    expect(after).toMatchObject({ status: "active", eventCount: before.eventCount, startedAt: before.startedAt });
  });

  it("unknown run id: 404", async () => {
    for (const [path, body] of idRoutes(randomUUID())) expectError(await owner.post(path, body), 404);
  });

  // Bug: a run id that isn't a UUID reaches Postgres and fails the cast:
  // 500 with an empty body. It should be the same 404 as an unknown id.
  it.fails("T-0516: a malformed run id is a 404, not a 500", async () => {
    for (const [path, body] of idRoutes("not-a-uuid")) expectError(await owner.post(path, body), 404);
  });
});

/* ---------- device prediction (T-0647) ---------- */

describe("GET /move?predict=1 + POST /move { predict } (the app predicts moves)", () => {
  it("the app gets the board's kit and a blinded state, and its predictions match the server", async () => {
    const c = guest();
    const run = await start(c, { mode: "endless", theme: "everything" });
    const view = expectContract("GET /api/combine/runs/[id]/move", await c.get(at(run.runId, "move"), { predict: "1" }));
    expect(view.pstate?.rng).toEqual({ rs: 0, blind: true });
    expect(view.kit, "the kit comes with ?predict=1").toBeTruthy();
    let kit = view.kit as unknown as Kit;
    // Only recipes within reach of the tiles in play: every ingredient is a kit item.
    const kitItems = new Set(kit.items.map((i) => i.id));
    for (const r of kit.recipes) for (const x of r.all) expect(kitItems.has(x), `${r.id} ingredient ${x}`).toBe(true);
    // Without ?predict=1 the view carries none of it.
    const plain = expectContract("GET /api/combine/runs/[id]/move", await c.get(at(run.runId, "move")));
    expect(plain.pstate).toBeUndefined();
    expect(plain.kit).toBeUndefined();

    let phone = view.pstate as unknown as GameState;
    const theme = view.theme as unknown as ThemeBundle["theme"];
    // A run of moves the way the app plays them: predict from the kit, send
    // with predict: true, take the answer. Drops cycle over the cells, so
    // some combine and some don't.
    let seq = 0;
    let predicted = 0;
    let waited = 0;
    for (let i = 0; i < 30 && !phone.over; i++) {
      const slot = phone.tray.findIndex((t) => t != null);
      if (slot < 0 || phone.choosing) break;
      const cell = (i * 7) % phone.board.length;
      const action = (phone.board[cell] == null ? { type: "place", slot, cell } : { type: "drop-on", slot, cell }) as Action;
      let guess: ReturnType<typeof reduce> | null = null;
      try {
        guess = reduce(phone, kitBundle(theme, kit), action);
      } catch (e) {
        if (!(e instanceof BlindRngError)) throw e;
      }
      // Paced under the 20-a-second burst limit, as the app's one-at-a-time sends are.
      await new Promise((r) => setTimeout(r, 60));
      const res = expectContract(
        "POST /api/combine/runs/[id]/move",
        await c.post(at(run.runId, "move"), { seq: seq + 1, action, predict: true }),
      );
      if (guess) {
        predicted++;
        expect(sameVisibleEvents(guess.events, res.events as never), `move ${i + 1} (${action.type}) played out as predicted`).toBe(true);
      } else waited++;
      seq = res.seq;
      if (!res.noop) phone = applyPredictDiff(phone, res.pdiff!);
      kit = mergeKit(kit, res.kit as unknown as Kit);
    }
    expect(predicted, `predicted ${predicted}, waited ${waited}`).toBeGreaterThan(waited);
    const again = expectContract("GET /api/combine/runs/[id]/move", await c.get(at(run.runId, "move"), { predict: "1" }));
    expect(canonicalJson(phone), "the app's copy is the server's, blinded").toBe(canonicalJson(again.pstate));
    expect(again.pstate?.rng).toEqual({ rs: 0, blind: true });
  });
});

/* ---------- /moves, deprecated (T-0645 app update only) ---------- */

describe("POST /moves (deprecated)", () => {
  it("replays a batch; a retry gets the first answer; a stale from is a 409", async () => {
    const c = guest();
    const run = await start(c, { mode: "endless", theme: "everything" });
    const body = { from: 0, actions: [place(run.state)] };
    const res = expectContract("POST /api/combine/runs/[id]/moves", await c.post(at(run.runId, "moves"), body));
    expect(res).toMatchObject({ seq: 1, diverged: false });
    const again = expectContract("POST /api/combine/runs/[id]/moves", await c.post(at(run.runId, "moves"), body));
    expect(again).toMatchObject({ seq: 1, replayed: true });
    const stale = await c.post(at(run.runId, "moves"), { from: 0, actions: [{ type: "swap" }] });
    expectError(stale, 409);
    expect(stale.json).toMatchObject({ expected: 1 });
  });

  it("a client that drifted gets the server's state back; the server's stays the record", async () => {
    const c = guest();
    const run = await start(c, { mode: "endless", theme: "everything" });
    const res = expectContract(
      "POST /api/combine/runs/[id]/moves",
      await c.post(at(run.runId, "moves"), { from: 0, actions: [place(run.state)], hash: "0000000000000000" }),
    );
    expect(res).toMatchObject({ seq: 1, diverged: true });
    expect(res.state?.moves).toBe(1);
  });

  it("refuses bad bodies", async () => {
    const c = guest();
    const run = await start(c, { mode: "endless", theme: "everything" });
    for (const body of [{}, { from: 0, actions: [] }, { from: -1, actions: [{ type: "swap" }] }, { from: 0, actions: [{ type: "nope" }] }]) {
      expectError(await c.post(at(run.runId, "moves"), body), 400);
    }
    expectError(await c.post(at(run.runId, "moves"), { from: 0, actions: Array(65).fill({ type: "swap" }) }), 400);
    expectError(await c.post(at(run.runId, "moves"), { from: 0, actions: [{ type: "debug-toggle" }] }), 422);
  });
});

/* ---------- checkpoint ---------- */

describe("POST /api/combine/runs/[id]/checkpoint", () => {
  it("replays the batch and returns the new state", async () => {
    const c = guest();
    const run = await start(c, { mode: "endless", theme: "everything" });
    const cp = await checkpoint(c, run.runId, 0, [place(run.state)]);
    expect(cp).toMatchObject({ eventCount: 1, appliedCount: 1, epoch: 1 });
    expect(cp.events.map((e) => e.type)).toContain("placed");
    expect(cp.state.moves).toBe(1);
    expect((await runRow(run.runId)).eventCount).toBe(1);
  });

  it("refuses bad bodies", async () => {
    const c = guest();
    const { runId } = await start(c, { mode: "endless", theme: "everything" });
    const send = (body: unknown) => c.post(at(runId, "checkpoint"), body);
    expectError(await send("{not json"), 400);
    expectError(await send({ actions: [] }), 400);
    expectError(await send({ baseEventCount: -1, actions: [] }), 400);
    expectError(await send({ baseEventCount: "0", actions: [] }), 400);
    expectError(await send({ baseEventCount: 0, actions: "place" }), 400);
    expectError(await send({ baseEventCount: 0, actions: [{ type: "DROP TABLE" }] }), 400);
    expectError(await send({ baseEventCount: 0, actions: Array.from({ length: 101 }, () => ({ type: "hint" })) }), 413);
  });

  it("409 with the server's truth when the base count is off", async () => {
    const c = guest();
    const { runId } = await startScored(c, { mode: "endless", theme: "everything" });
    const res = await c.post(at(runId, "checkpoint"), { baseEventCount: 0, actions: [{ type: "hint" }] });
    expectError(res, 409);
    const body = parseOrThrow("409", CheckpointConflict, res);
    expect(body).toMatchObject({ error: "event count mismatch", serverEventCount: 1 });
  });

  it("409 engineVersionMismatch on a run from an older engine", async () => {
    const c = guest();
    const run = await startScored(c, { mode: "endless", theme: "everything" });
    await makeStale(run.runId);
    const res = await c.post(at(run.runId, "checkpoint"), { baseEventCount: 1, actions: [{ type: "hint" }] });
    expectError(res, 409);
    expect(parseOrThrow("409", CheckpointConflict, res)).toMatchObject({
      engineVersionMismatch: true,
      serverEventCount: 1,
    });
    expect((await runRow(run.runId)).eventCount).toBe(1);
  });

  it("422 for a debug action from a player", async () => {
    const c = guest();
    const { runId } = await start(c, { mode: "endless", theme: "everything" });
    const res = await c.post(at(runId, "checkpoint"), { baseEventCount: 0, actions: [{ type: "hint" }, { type: "debug-toggle" }] });
    expectError(res, 422);
    expect(res.json).toMatchObject({ at: 1 });
    expect((await runRow(runId)).eventCount).toBe(0);
  });

  // A burst, not harness.expectRateLimit: this bucket refills at 1/s and
  // each run request takes ~150 ms on the dev server, so a sequential walk
  // gets ~12 refills before it reaches the limit and lands on the margin.
  it("rate limit: refuses past 60 a minute on one run from one visitor", async () => {
    const c = guest();
    const { runId } = await start(c, { mode: "endless", theme: "everything" });
    const burst = await Promise.all(Array.from({ length: 75 }, () => c.post(at(runId, "checkpoint"), {})));
    const limited = burst.filter((r) => r.status === 429);
    const allowed = burst.filter((r) => r.status !== 429);
    expect(limited.length, "a 429 in the burst").toBeGreaterThan(0);
    expect(limited[0].headers.get("retry-after"), "429 carries Retry-After").toBeTruthy();
    expect(allowed.length).toBeGreaterThanOrEqual(60);
    expect(allowed.length).toBeLessThanOrEqual(Math.ceil(60 * 1.2));
    // Keyed per run id: the same visitor on another id isn't limited (the
    // empty body is then refused on its own merits).
    expectError(await c.post(at(randomUUID(), "checkpoint"), {}), 400);
  });
});

/* ---------- finish ---------- */

describe("POST /api/combine/runs/[id]/finish", () => {
  it("signed in: banks the server's totals to progress; a repeat is a no-op", async () => {
    const c = await user("runs-finish");
    const before = await combineStats(c);
    const run = await startScored(c, { mode: "endless", theme: "everything" });
    const fin = expectContract(
      "POST /api/combine/runs/[id]/finish",
      await c.post(at(run.runId, "finish"), { baseEventCount: run.eventCount, actions: [{ type: "finish" }] }),
    );
    expect(fin).toMatchObject({ ended: true, durationMs: null, eventCount: run.eventCount + 1 });
    expect(fin.state.over).toBe(true);
    expect((await runRow(run.runId)).status).toBe("ended");

    const after = await combineStats(c);
    expect(after.totalRuns).toBe(before.totalRuns + 1);
    expect(after.totalScoreEver).toBe(before.totalScoreEver + fin.state.score);
    // An endless run is this score season's, not old scoring (T-0519).
    expect(after.bestScoreEver).toBe(fin.state.score);
    expect(after.legacyBestByTheme).toEqual({});

    const again = expectContract(
      "POST /api/combine/runs/[id]/finish",
      await c.post(at(run.runId, "finish"), { baseEventCount: 0, actions: [] }),
    );
    expect(again).toMatchObject({ alreadyEnded: true });
    expect((await combineStats(c)).totalRuns).toBe(after.totalRuns);

    const late = await c.post(at(run.runId, "checkpoint"), { baseEventCount: fin.eventCount, actions: [] });
    expectError(late, 409);
    expect(parseOrThrow("409", CheckpointConflict, late)).toMatchObject({ status: "ended" });
  });

  it("daily: start-daily stamps the clock once; finish is timed by the server", async () => {
    const c = await user("runs-finish-daily");
    const run = await start(c, { mode: "daily", theme: "everything", dailyKey: utcToday() });
    const s1 = expectContract("POST /api/combine/runs/[id]/start-daily", await c.post(at(run.runId, "start-daily")));
    expect(s1.runId).toBe(run.runId);
    expect(s1.startedAt).not.toBeNull();
    const s2 = expectContract("POST /api/combine/runs/[id]/start-daily", await c.post(at(run.runId, "start-daily")));
    expect(s2.startedAt).toBe(s1.startedAt);
    // The clock survives a reload: a resumed start carries it.
    expect((await start(c, { mode: "daily", theme: "everything", dailyKey: utcToday() })).startedAt).toBe(s1.startedAt);

    const cp = await checkpoint(c, run.runId, 0, [place(run.state)]);
    const fin = expectContract(
      "POST /api/combine/runs/[id]/finish",
      await c.post(at(run.runId, "finish"), { baseEventCount: cp.eventCount, actions: [{ type: "finish" }], durationMs: 1 }),
    );
    expect("durationMs" in fin && typeof fin.durationMs === "number").toBe(true);
    expect((await combineStats(c)).totalRuns).toBe(1);
  });

  it("422 when the replay doesn't end the run", async () => {
    const c = guest();
    const { runId } = await start(c, { mode: "endless", theme: "everything" });
    // A fresh deal can leave the tray with nothing to make, and with helpers
    // in hand that's the "last chance" state, where `finish` is allowed at
    // score 0. Spend the helpers so the run is plainly not over.
    await withoutHelpers(runId);
    expectError(await c.post(at(runId, "finish"), { baseEventCount: 0, actions: [] }), 422);
    // `finish` with nothing scored and no last chance is refused by the reducer, so still not over.
    expectError(await c.post(at(runId, "finish"), { baseEventCount: 0, actions: [{ type: "finish" }] }), 422);
    expect((await runRow(runId)).status).toBe("active");
  });

  it("refuses bad bodies", async () => {
    const c = guest();
    const { runId } = await start(c, { mode: "endless", theme: "everything" });
    const send = (body: unknown) => c.post(at(runId, "finish"), body);
    expectError(await send("{not json"), 400);
    expectError(await send({ actions: [] }), 400);
    expectError(await send({ baseEventCount: 0 }), 400);
    expectError(await send({ baseEventCount: 0, actions: [{ type: "nope" }] }), 400);
    expectError(await send({ baseEventCount: 0, actions: Array.from({ length: 101 }, () => ({ type: "hint" })) }), 413);
  });

  it("409 on a stale base with nothing to replay and nothing to rescue", async () => {
    const c = guest();
    const { runId } = await startScored(c, { mode: "endless", theme: "everything" });
    const res = await c.post(at(runId, "finish"), { baseEventCount: 0, actions: [] });
    expectError(res, 409);
    expect(parseOrThrow("409", FinishConflict, res)).toMatchObject({ error: "event count mismatch", serverEventCount: 1 });
  });

  it("a stale base with the terminating action still finishes (T-0319)", async () => {
    const c = await user("runs-finish-race");
    const run = await startScored(c, { mode: "endless", theme: "everything" });
    const fin = expectContract(
      "POST /api/combine/runs/[id]/finish",
      await c.post(at(run.runId, "finish"), { baseEventCount: 0, actions: [{ type: "finish" }] }),
    );
    expect(fin).toMatchObject({ ended: true });
    expect((await combineStats(c)).totalRuns).toBe(1);
  });

  it("rescue: the stored state is already over, the base is stale (T-0315)", async () => {
    const c = await user("runs-rescue-count");
    const run = await startOverButActive(c, { mode: "endless", theme: "everything" });
    const fin = expectContract(
      "POST /api/combine/runs/[id]/finish",
      await c.post(at(run.runId, "finish"), { baseEventCount: 0, actions: [] }),
    );
    expect(fin).toMatchObject({ ended: true, rescued: "event-count", eventCount: run.eventCount });
    expect((await runRow(run.runId)).status).toBe("ended");
    expect((await combineStats(c)).totalRuns).toBe(1);
  });

  it("rescue: the stored state is already over, the engine has moved on (T-0315)", async () => {
    const c = await user("runs-rescue-engine");
    const run = await startOverButActive(c, { mode: "endless", theme: "everything" });
    await makeStale(run.runId);
    const fin = expectContract(
      "POST /api/combine/runs/[id]/finish",
      await c.post(at(run.runId, "finish"), { baseEventCount: run.eventCount, actions: [] }),
    );
    expect(fin).toMatchObject({ ended: true, rescued: "engine-version" });
    expect((await combineStats(c)).totalRuns).toBe(1);
  });

  it("409 engineVersionMismatch when the stale run isn't over", async () => {
    const c = guest();
    const run = await startScored(c, { mode: "endless", theme: "everything" });
    await makeStale(run.runId);
    const res = await c.post(at(run.runId, "finish"), { baseEventCount: 1, actions: [{ type: "finish" }] });
    expectError(res, 409);
    expect(parseOrThrow("409", FinishConflict, res)).toMatchObject({ engineVersionMismatch: true });
    expect((await runRow(run.runId)).status).toBe("active");
  });

  it("guest: the run ends with no account to bank to", async () => {
    const c = guest();
    const run = await startScored(c, { mode: "endless", theme: "everything" });
    const fin = expectContract(
      "POST /api/combine/runs/[id]/finish",
      await c.post(at(run.runId, "finish"), { baseEventCount: 1, actions: [{ type: "finish" }] }),
    );
    expect(fin).toMatchObject({ ended: true });
  });
});

/* ---------- start-daily ---------- */

describe("POST /api/combine/runs/[id]/start-daily", () => {
  it("guest daily: stamps startedAt", async () => {
    const c = guest();
    const run = await start(c, { mode: "daily", theme: "everything", dailyKey: utcToday() });
    expect(run.startedAt).toBeNull();
    const res = expectContract("POST /api/combine/runs/[id]/start-daily", await c.post(at(run.runId, "start-daily")));
    expect(Date.parse(res.startedAt!)).toBeGreaterThan(Date.now() - 60_000);
  });
});

/* ---------- finalize-legacy ---------- */

describe("POST /api/combine/runs/[id]/finalize-legacy", () => {
  it("banks a stale-engine run from the last checkpoint, never the client's claim (T-0517)", async () => {
    const c = await user("runs-legacy");
    const run = await startScored(c, { mode: "endless", theme: "everything" });
    const send = (body: unknown) => c.post(at(run.runId, "finalize-legacy"), body);
    const claim = {
      state: { score: 999_999, made: 999, moves: run.state.moves + 50, chapter: 9, found: [...run.state.found, "made-up"] },
      durationMs: 1000,
    };

    // Current engine: this isn't the route.
    expectError(await send(claim), 400);

    await makeStale(run.runId);
    expectError(await send("{not json"), 400);

    const before = await combineStats(c);
    const res = expectContract("POST /api/combine/runs/[id]/finalize-legacy", await send(claim));
    expect(res).toEqual({ finalized: true, progressWritten: true, engineVersion: ENGINE_VERSION - 1 });
    expect((await runRow(run.runId)).status).toBe("invalidated");
    const after = await combineStats(c);
    expect(after.totalRuns).toBe(before.totalRuns + 1);
    expect(after.totalScoreEver - before.totalScoreEver).toBe(run.state.score);

    expect(expectContract("POST /api/combine/runs/[id]/finalize-legacy", await send(claim))).toEqual({ alreadyEnded: true });
  });

  it("an older client's body with no state still banks", async () => {
    const c = await user("runs-legacy-empty");
    const run = await startScored(c, { mode: "endless", theme: "everything" });
    await makeStale(run.runId);
    const res = expectContract("POST /api/combine/runs/[id]/finalize-legacy", await c.post(at(run.runId, "finalize-legacy"), {}));
    expect(res).toMatchObject({ finalized: true, progressWritten: true });
  });
});

/* ---------- stale daily: prompt and finalize ---------- */

describe("stale dailies", () => {
  it("GET stale-daily: null for no identity and for guests", async () => {
    expect(expectContract("GET /api/combine/runs/stale-daily", await guest().get(STALE))).toEqual({ run: null });
    const anon = guest();
    const run = await start(anon, { mode: "daily", theme: "everything", dailyKey: utcToday() });
    await backdate(run.runId, dayOffset(-40));
    expect(expectContract("GET /api/combine/runs/stale-daily", await anon.get(STALE))).toEqual({ run: null });
  });

  it("signed in: prompts with totals only, then save banks it on its own day", async () => {
    const c = await user("runs-stale-save");
    const run = await startScored(c, { mode: "daily", theme: "everything", dailyKey: utcToday() });
    const send = (body: unknown) => c.post(at(run.runId, "finalize-stale"), body);

    // Today's run isn't stale.
    expect(expectContract("GET /api/combine/runs/stale-daily", await c.get(STALE, { today: utcToday() }))).toEqual({ run: null });
    expectError(await send({ action: "save", today: utcToday() }), 400);

    const day = dayOffset(-40);
    await backdate(run.runId, day);
    const prompt = expectContract("GET /api/combine/runs/stale-daily", await c.get(STALE, { today: utcToday() })).run;
    expect(prompt).toEqual({
      runId: run.runId,
      dailyKey: day,
      theme: "everything",
      score: run.state.score,
      moves: 1,
      made: run.state.made,
      manifestFound: 0,
      manifestSize: run.state.manifest!.length,
    });

    expectError(await send("{not json"), 400);
    expectError(await send({ action: "keep" }), 400);

    const before = await combineStats(c);
    const saved = expectContract("POST /api/combine/runs/[id]/finalize-stale", await send({ action: "save", today: utcToday() }));
    expect(saved).toMatchObject({ ended: true, progressWritten: true, dailyKey: day });
    expect((await combineStats(c)).totalRuns).toBe(before.totalRuns + 1);
    expect(expectContract("GET /api/combine/runs/stale-daily", await c.get(STALE))).toEqual({ run: null });

    expect(expectContract("POST /api/combine/runs/[id]/finalize-stale", await send({ action: "save" }))).toEqual({ alreadyEnded: true });
  });

  it("discard ends it without banking; non-daily runs are refused", async () => {
    const c = await user("runs-stale-discard");
    const run = await startScored(c, { mode: "daily", theme: "everything", dailyKey: utcToday() });
    await backdate(run.runId, dayOffset(-41));
    const res = expectContract(
      "POST /api/combine/runs/[id]/finalize-stale",
      await c.post(at(run.runId, "finalize-stale"), { action: "discard" }),
    );
    expect(res).toEqual({ ended: true, progressWritten: false });
    expect((await combineStats(c)).totalRuns).toBe(0);

    const endless = await start(c, { mode: "endless", theme: "everything" });
    expectError(await c.post(at(endless.runId, "finalize-stale"), { action: "discard" }), 400);
  });
});

/* ---------- move (dev-only spike, T-0528) ---------- */

describe("POST /api/combine/runs/[id]/move (open to players, T-0586)", () => {
  /** A production-shaped call (T-0586): no dev key, and the origin-lock
   *  header Cloudflare adds, which switches every dev hook off. */
  const dev = () => ({ "x-origin-lock": "contract" });

  it("works for the run's owner with no dev key and no extra headers", async () => {
    const c = guest();
    const run = await start(c, { mode: "endless", theme: "everything" });
    expectContract("POST /api/combine/runs/[id]/move", await c.post(at(run.runId, "move"), { seq: 1, action: place(run.state) }));
    expect((await runRow(run.runId)).eventCount).toBe(1);
  });

  it("rate limit: a burst past 20 a second gets 429 with Retry-After", async () => {
    const c = guest();
    const run = await start(c, { mode: "endless", theme: "everything" });
    // Bad seqs cost nothing to answer, but each one still takes a token.
    const all = await Promise.all(Array.from({ length: 30 }, () => c.post(at(run.runId, "move"), { seq: 99, action: { type: "swap" } }, dev())));
    const limited = all.filter((r) => r.status === 429);
    expect(limited.length).toBeGreaterThan(0);
    expect(Number(limited[0].headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(all.filter((r) => r.status === 409).length).toBeGreaterThan(0);
    // Another owner on the same IP has their own bucket.
    const other = guest();
    const theirs = await start(other, { mode: "endless", theme: "everything" });
    expect((await other.post(at(theirs.runId, "move"), { seq: 99, action: { type: "swap" } }, dev())).status).toBe(409);
  });

  it("applies one move, replays a retry, refuses a seq that isn't next", async () => {
    const c = guest();
    const run = await start(c, { mode: "endless", theme: "everything" });
    const action = place(run.state);
    const res = await c.post(at(run.runId, "move"), { seq: 1, action }, dev());
    const body = expectContract("POST /api/combine/runs/[id]/move", res);
    expect(body).toMatchObject({ seq: 1, noop: false });
    expect(res.headers.get("server-timing")).toMatch(/step;dur=/);
    // The dealer's future stays on the server.
    expect(JSON.stringify(res.json)).not.toContain('"rng"');
    expect((await runRow(run.runId)).eventCount).toBe(1);

    const again = await c.post(at(run.runId, "move"), { seq: 1, action }, dev());
    expect(again.status).toBe(200);
    expect(again.json).toMatchObject({ seq: 1, replayed: true });
    expect((await runRow(run.runId)).eventCount).toBe(1);

    expectError(await c.post(at(run.runId, "move"), { seq: 5, action: { type: "swap" } }, dev()), 409);
    // Someone else's run is a 404, like every run route.
    const intruder = guest();
    await start(intruder, { mode: "endless", theme: "everything" });
    expectError(await intruder.post(at(run.runId, "move"), { seq: 2, action: { type: "swap" } }, dev()), 404);
  });

  it("GET: the current view with items for every tile, never rng or seed (T-0547)", async () => {
    const c = guest();
    const run = await start(c, { mode: "endless", theme: "everything" });
    const res = await c.get(at(run.runId, "move"), undefined, dev());
    const body = expectContract("GET /api/combine/runs/[id]/move", res);
    expect(body.seq).toBe(0);
    expect(JSON.stringify(res.json)).not.toContain('"rng"');
    expect(JSON.stringify(res.json)).not.toContain('"initialSeed"');
    expect(JSON.stringify(res.json)).not.toContain('"recipes"');
    for (const id of [...body.state.board, ...body.state.tray, ...body.state.hold]) {
      if (id) expect(body.items[id], `item ${id}`).toBeTruthy();
    }
    const intruder = guest();
    await start(intruder, { mode: "endless", theme: "everything" });
    expectError(await intruder.get(at(run.runId, "move"), undefined, dev()), 404);
  });

  it("POST: items carry what the move brought into view; a refused hint sends none", async () => {
    const c = guest();
    const run = await start(c, { mode: "endless", theme: "everything" });
    const view = expectContract("GET /api/combine/runs/[id]/move", await c.get(at(run.runId, "move"), undefined, dev()));
    const res = await c.post(at(run.runId, "move"), { seq: 1, action: place(run.state) }, dev());
    const body = expectContract("POST /api/combine/runs/[id]/move", res);
    // Ids already in view aren't resent.
    for (const id of Object.keys(body.items)) expect(view.items[id]).toBeUndefined();
    // Spend every hint, then one more: the refused one is a noop without a hint.
    let seq = body.seq;
    for (let i = 0; i < 20; i++) {
      const h = await c.post(at(run.runId, "move"), { seq: seq + 1, action: { type: "hint" } }, dev());
      expect(h.status).toBe(200);
      if ((h.json as { noop: boolean }).noop) {
        expect(h.json).not.toHaveProperty("hint");
        return;
      }
      seq = (h.json as { seq: number }).seq;
    }
    throw new Error("hints never ran out");
  });
  it("POST: each discovery says whether it's a first-ever find and carries the fact (T-0557)", async () => {
    const c = await user("runs-move-discoveries");
    // A pinned board, so the placement budget below always reaches a find.
    const run = expectContract(
      "POST /api/combine/runs/start",
      await c.post(START, { mode: "endless", theme: "everything" }, { "x-dev-key": process.env.DEV_LOGIN_KEY ?? "", "x-dev-seed": "424242" }),
    ) as FullStart;
    runIds.add(run.runId);
    let view = expectContract("GET /api/combine/runs/[id]/move", await c.get(at(run.runId, "move"), undefined, dev()));
    let state = view.state as unknown as { board: (string | null)[]; tray: (string | null)[]; over: boolean };
    let seq = view.seq;
    const side = Math.round(Math.sqrt(state.board.length));
    const near = (i: number) => [i - side, i + side, i % side ? i - 1 : -1, (i + 1) % side ? i + 1 : -1].filter((j) => j >= 0 && j < state.board.length);
    let seen = 0;
    for (let i = 0; i < 80 && !state.over && seen === 0; i++) {
      const slot = state.tray.findIndex((t) => t != null);
      const empty = state.board.map((t, j) => (t == null ? j : -1)).filter((j) => j >= 0);
      if (slot < 0 || !empty.length) break;
      // Next to other tiles, so combines happen.
      const cell = empty.find((j) => near(j).some((k) => state.board[k] != null)) ?? empty[0];
      const res = await c.post(at(run.runId, "move"), { seq: seq + 1, action: { type: "place", slot, cell } }, dev());
      const body = expectContract("POST /api/combine/runs/[id]/move", res) as {
        seq: number;
        noop: boolean;
        events: Array<{ type: string; out?: string }>;
        discoveries?: Record<string, { firstLifetime: boolean; fact: string | null }>;
      };
      const found = body.events.filter((e) => e.type === "discovery").map((e) => e.out!);
      if (found.length) {
        expect(Object.keys(body.discoveries ?? {}).sort()).toEqual([...new Set(found)].sort());
        for (const id of found) expect(body.discoveries![id].firstLifetime, id).toBe(true);
        seen += found.length;
      } else {
        expect(body).not.toHaveProperty("discoveries");
      }
      seq = body.seq;
      view = expectContract("GET /api/combine/runs/[id]/move", await c.get(at(run.runId, "move"), undefined, dev()));
      state = view.state as unknown as typeof state;
    }
    expect(seen, "a discovery within 80 placements").toBeGreaterThan(0);
  });
});

/* ---------- thin clients (the native app, T-0557) ---------- */

describe("thin view: ?view=thin on start and finish, item and book (T-0557)", () => {
  /** A production-shaped call (T-0586): no dev key, and the origin-lock
   *  header Cloudflare adds, which switches every dev hook off. */
  const dev = () => ({ "x-origin-lock": "contract" });
  const noSecrets = (res: Res, keys = ['"rng"', '"initialSeed"', '"lastSnapshot"', '"seed"', '"recipes"', '"lifetimeKnown"']) => {
    for (const k of keys) {
      expect(res.text, k).not.toContain(k);
    }
  };

  it("start: the client view, affordances and items instead of seed and state; the web's shape is unchanged", async () => {
    const c = guest();
    const res = await c.post(`${START}?view=thin`, { mode: "endless", theme: "everything" });
    const thin = expectContract("POST /api/combine/runs/start", res);
    runIds.add(thin.runId);
    noSecrets(res);
    expect(thin).toMatchObject({ resumed: false, eventCount: 0, scoreSeason: expect.any(Number) });
    const body = res.json as { state: State & { canUndo: boolean }; items: Record<string, unknown> };
    expect(body.state.canUndo).toBe(false);
    // The drag ghost's verdicts: occupied cells only, keyed by tray/hold
    // slot, and by board cell for Move while one is left (T-0665), never
    // the moving tile's own cell.
    const { onOk } = (res.json as { affordances: { onOk: Record<string, number[]> } }).affordances;
    for (const [k, cells] of Object.entries(onOk)) {
      expect(k).toMatch(/^(tray|hold|board):\d+$/);
      for (const c of cells) expect(body.state.board[c], `cell ${c}`).toBeTruthy();
      if (k.startsWith("board:")) {
        expect(body.state.board[Number(k.slice(6))], k).toBeTruthy();
        expect(cells).not.toContain(Number(k.slice(6)));
      }
    }
    for (const id of [...body.state.board, ...body.state.tray, ...body.state.hold]) {
      if (id) expect(body.items[id], `item ${id}`).toBeTruthy();
    }
    // Resuming answers the same way, from the stored state.
    const again = await c.post(`${START}?view=thin`, { mode: "endless", theme: "everything" });
    expect(expectContract("POST /api/combine/runs/start", again)).toMatchObject({ runId: thin.runId, resumed: true });
    noSecrets(again);
    // Without the query the web still gets seed and the full state.
    const full = await start(c, { mode: "endless", theme: "everything" });
    expect(full).toMatchObject({ runId: thin.runId, seed: expect.any(Number) });
    expect(full.state).toHaveProperty("rng");
  });

  it("D14: a production-shaped client never gets the seed, the RNG, recipes or an unfound name (T-0586)", async () => {
    const c = guest();
    // Prod-shaped: the origin lock switches dev hooks off, so x-dev-seed is ignored.
    const res = await c.post(`${START}?view=thin`, { mode: "endless", theme: "everything" }, { ...dev(), "x-dev-seed": "424242" });
    const thin = expectContract("POST /api/combine/runs/start", res);
    runIds.add(thin.runId);
    const secrets = ['"rng"', '"initialSeed"', '"seed"', '"lastSnapshot"', '"lifetimeKnown"', '"recipes"', '"byIngredient"', '"madeCountsEma"', '"recentTrays"'];
    noSecrets(res, secrets);
    type View = State & {
      history: string[];
      found: string[];
      shelf: string[];
      choosing: { outputs?: unknown[] } | null;
      missions: { target?: string | null }[] | null;
      manifest: string[] | null;
      bonus: string[] | null;
    };
    let view = (res.json as { state: View }).state;
    /** Every id the client is given a name for is on the table, in the
     *  history, already found, or a goal the board shows (a mission's
     *  target, the daily's list): never an output it hasn't made. */
    type Aff = { missionExamples: Record<string, string[]> };
    const named = (items: Record<string, unknown>, v: View, aff?: Aff) => {
      const goals = [...(v.missions ?? []).map((m) => m.target ?? null), ...(v.manifest ?? []), ...(v.bonus ?? [])];
      const seen = new Set([...v.board, ...v.tray, ...v.hold, ...v.history, ...v.found, ...v.shelf, ...goals].filter(Boolean) as string[]);
      for (const id of Object.keys(items)) expect(seen.has(id), `named ${id}`).toBe(true);
      // A mission's examples (T-0594) are things the player knows: a guest
      // has no collection, so only this run's finds.
      const found = new Set(v.found);
      for (const id of Object.values(aff?.missionExamples ?? {}).flat()) expect(found.has(id), `example ${id}`).toBe(true);
    };
    named((res.json as { items: Record<string, unknown> }).items, view, (res.json as { affordances: Aff }).affordances);
    let seq = 0;
    for (let k = 0; k < 8; k++) {
      const slot = view.tray.findIndex((t) => t != null);
      const cell = view.board.findIndex((t) => t == null);
      if (slot < 0 || cell < 0) break;
      const r = await c.post(at(thin.runId, "move"), { seq: seq + 1, action: { type: "place", slot, cell }, full: true }, dev());
      expect(r.status, r.text).toBe(200);
      noSecrets(r, secrets);
      const body = r.json as { seq: number; state: View; items: Record<string, unknown>; affordances: Aff };
      seq = body.seq;
      view = body.state;
      named(body.items, view, body.affordances);
      if (view.choosing) break;
    }
    const got = await c.get(at(thin.runId, "move"), undefined, dev());
    noSecrets(got, secrets);
    named((got.json as { items: Record<string, unknown> }).items, (got.json as { state: View }).state, (got.json as { affordances: Aff }).affordances);
  });

  it("D14: a kind mission's examples are only things the player knows, this run or their collection (T-0594)", async () => {
    const c = guest();
    const thin = expectContract("POST /api/combine/runs/start", await c.post(`${START}?view=thin`, { mode: "endless", theme: "everything" }, dev()));
    runIds.add(thin.runId);
    // A kind with at least three collectables in the theme, from the book.
    const book = expectContract("GET /api/combine/runs/[id]/book", await c.get(at(thin.runId, "book"), undefined, dev()));
    const { kind, all } = book.kinds.find((k) => k.all.length >= 3)!;
    const [mine, collected, unknown] = all;
    // The run as a returning player has it: one of the kind made this run,
    // one in the collection, and a kind mission on show.
    const stored = (await runRow(thin.runId)).stateJson as Record<string, unknown>;
    await getDb()
      .update(schema.combineRuns)
      .set({
        stateJson: {
          ...stored,
          found: [mine],
          lifetimeKnown: [collected],
          missions: [{ id: 99, kind: "kind", target: kind, need: 2, have: 0, reward: 200, helper: null, dealtAt: 0, turns: null }],
        },
      })
      .where(eq(schema.combineRuns.id, thin.runId));
    const got = await c.get(at(thin.runId, "move"), undefined, dev());
    const body = expectContract("GET /api/combine/runs/[id]/move", got);
    noSecrets(got, ['"rng"', '"initialSeed"', '"seed"', '"lastSnapshot"', '"lifetimeKnown"', '"recipes"']);
    expect(body.affordances.missionExamples).toEqual({ "99": [mine, collected] });
    expect(body.items[mine]).toBeTruthy();
    expect(body.items[collected]).toBeTruthy();
    // The rest of the kind stays unnamed unless it's on the table.
    const table = [...body.state.board, ...body.state.tray, ...body.state.hold];
    if (!table.includes(unknown)) expect(body.items[unknown]).toBeUndefined();
  });

  it("finish: every state shape is the client view", async () => {
    const c = guest();
    const run = await startScored(c, { mode: "endless", theme: "everything" });
    const res = await c.post(`${at(run.runId, "finish")}?view=thin`, { baseEventCount: run.eventCount, actions: [{ type: "finish" }] });
    const fin = expectContract("POST /api/combine/runs/[id]/finish", res);
    expect(fin).toMatchObject({ ended: true });
    expect(fin.state).toMatchObject({ over: true, score: run.state.score });
    noSecrets(res);
    const again = await c.post(`${at(run.runId, "finish")}?view=thin`, { baseEventCount: 0, actions: [] });
    expect(expectContract("POST /api/combine/runs/[id]/finish", again)).toMatchObject({ alreadyEnded: true });
    noSecrets(again);
    // The 409 carries the view too.
    const other = await startScored(c, { mode: "endless", theme: "everything", restart: true });
    const conflict = await c.post(`${at(other.runId, "finish")}?view=thin`, { baseEventCount: 0, actions: [] });
    expectError(conflict, 409);
    noSecrets(conflict);
  });

  it("item: owner only; reveals only what the player has found", async () => {
    const c = guest();
    const run = await start(c, { mode: "endless", theme: "everything" });
    const tile = run.state.tray.find((t) => t != null)!;
    const res = await c.get(at(run.runId, "item"), { item: tile }, dev());
    const card = expectContract("GET /api/combine/runs/[id]/item", res);
    expect(card.item.id).toBe(tile);
    expect(card.items[tile]).toBeTruthy();
    // A fresh guest has found nothing: no recipes, no named outputs, no Explore link.
    expect(card.known).toBe(false);
    expect(card.recipes).toEqual([]);
    expect(card.goesInto).toEqual([]);
    expect(card.canExplore).toBe(false);
    // `recipes` here is the card's own (empty) list, never the theme's.
    noSecrets(res, ['"rng"', '"initialSeed"', '"lastSnapshot"', '"seed"', '"lifetimeKnown"', '"byIngredient"']);
    expectError(await c.get(at(run.runId, "item"), undefined, dev()), 400);
    expectError(await c.get(at(run.runId, "item"), { item: "contract-no-such-item" }, dev()), 404);
    const intruder = guest();
    await start(intruder, { mode: "endless", theme: "everything" });
    expectError(await intruder.get(at(run.runId, "item"), { item: tile }, dev()), 404);
  });

  it("evidence: owner only; nothing for what the player hasn't found (T-0762)", async () => {
    const c = guest();
    const run = await start(c, { mode: "endless", theme: "everything" });
    const tiles = [...run.state.board, ...run.state.tray, ...run.state.hold].filter((t): t is string => t != null);
    const res = await c.get(at(run.runId, "evidence"), { item: tiles[0] }, dev());
    const none = expectContract("GET /api/combine/runs/[id]/evidence", res);
    expect(none).toMatchObject({ item: tiles[0], known: false, recipes: [], links: [], withheld: 0 });
    noSecrets(res, ['"rng"', '"initialSeed"', '"lastSnapshot"', '"seed"', '"lifetimeKnown"']);
    expectError(await c.get(at(run.runId, "evidence"), undefined, dev()), 400);
    expectError(await c.get(at(run.runId, "evidence"), { item: "contract-no-such-item" }, dev()), 404);
    const intruder = guest();
    await start(intruder, { mode: "endless", theme: "everything" });
    expectError(await intruder.get(at(run.runId, "evidence"), { item: tiles[0] }, dev()), 404);

    // Once everything on the table is found, each card's evidence names only
    // items it sends, and only for recipes the card itself shows.
    const db = getDb();
    const [row] = await db.select().from(schema.combineRuns).where(eq(schema.combineRuns.id, run.runId));
    const state = row.stateJson as unknown as GameState;
    await db.update(schema.combineRuns).set({ stateJson: { ...state, found: [...new Set([...state.found, ...tiles])] } as never }).where(eq(schema.combineRuns.id, run.runId));
    for (const t of tiles.slice(0, 6)) {
      const card = expectContract("GET /api/combine/runs/[id]/item", await c.get(at(run.runId, "item"), { item: t }, dev()));
      const ev = expectContract("GET /api/combine/runs/[id]/evidence", await c.get(at(run.runId, "evidence"), { item: t }, dev()));
      expect(ev.known).toBe(true);
      const shown = new Set(card.recipes.flatMap((r) => (r.recipeId ? [r.recipeId] : [])));
      for (const r of ev.recipes) expect(shown.has(r.recipeId)).toBe(true);
      for (const l of [...ev.recipes.flatMap((r) => r.links), ...ev.links]) expect(ev.items[l.item], l.item).toBeTruthy();
    }
  });

  it("book: every collectable by kind, finds counted, no recipes", async () => {
    const c = guest();
    const run = await start(c, { mode: "endless", theme: "everything" });
    const res = await c.get(at(run.runId, "book"), undefined, dev());
    const book = expectContract("GET /api/combine/runs/[id]/book", res);
    expect(book.signedIn).toBe(false);
    expect(book.total).toBeGreaterThan(0);
    expect(book.kinds.reduce((n, k) => n + k.total, 0)).toBe(book.total);
    expect(book.kinds.reduce((n, k) => n + k.found.length, 0)).toBe(book.got);
    expect(Object.keys(book.items).length).toBe(book.total);
    noSecrets(res);
  });
});

describe("POST /api/combine/tutorial (T-0557)", () => {
  const TUT = "/api/combine/tutorial";
  /** A production-shaped call (T-0586): no dev key, and the origin-lock
   *  header Cloudflare adds, which switches every dev hook off. */
  const dev = () => ({ "x-origin-lock": "contract" });
  type Tut = z.infer<(typeof combineRunRoutes)["POST /api/combine/tutorial"]["response"]>;
  const noSecrets = (res: Res) => {
    for (const k of ['"rng"', '"initialSeed"', '"lastSnapshot"', '"seed"', '"lifetimeKnown"']) expect(res.text, k).not.toContain(k);
  };
  const step = async (c: Client, body: Record<string, unknown>) =>
    expectContract("POST /api/combine/tutorial", await c.post(TUT, body, dev())) as Tut;

  it("open: answers with no dev key and no identity (T-0586)", async () => {
    expectContract("POST /api/combine/tutorial", await guest().post(TUT, { lesson: 0, log: [] }));
  });

  it("replays a lesson on the rails: refuses what the step doesn't teach, finds are firsts", async () => {
    const c = guest();
    const first = await step(c, { lesson: 0, log: [] });
    expect(first.state.mode).toBe("tutorial");
    expect(first.tutorial).toMatchObject({ lesson: 0, step: 0, demo: true });
    expect(first.tutorial.lessons.length).toBeGreaterThan(5);
    const egg = first.tutorial.hl.tray[0];
    const other = [0, 1, 2].find((s) => s !== egg)!;
    // Off the rails: the other tray tile.
    const off = await step(c, { lesson: 0, log: [{ action: { type: "place", slot: other, cell: 14 } }] });
    expect(off).toMatchObject({ rejected: true, seq: 0, events: [] });
    expect(off.tutorial.step).toBe(0);
    const log: unknown[] = [{ action: { type: "place", slot: egg, cell: 14 } }];
    const placed = await step(c, { lesson: 0, log });
    expect(placed).toMatchObject({ rejected: false, seq: 1 });
    expect(placed.tutorial.step).toBe(1);
    log.push({ action: { type: "place", slot: placed.tutorial.hl.tray[0], cell: placed.tutorial.hl.board[0] } });
    const made = await step(c, { lesson: 0, log });
    expect(made.tutorial).toMatchObject({ step: 2, signal: "discovery-closed", spot: "discovery" });
    const disc = Object.values(made.discoveries ?? {});
    expect(disc.length).toBe(1);
    expect(disc[0].firstLifetime).toBe(true);
    // An earlier refused entry can't be in a log.
    expectError(await c.post(TUT, { lesson: 0, log: [{ action: { type: "place", slot: other, cell: 14 } }, ...log] }, dev()), 400);
    // Detail card and collection, on the tutorial's own bundle.
    const out = Object.keys(made.discoveries ?? {})[0];
    const extra = await step(c, { lesson: 0, log, item: out, book: true });
    expect(extra.detail?.item.id).toBe(out);
    expect(extra.detail?.known).toBe(true);
    expect(extra.book?.got).toBeGreaterThan(0);
    noSecrets(await c.post(TUT, { lesson: 0, log }, dev()));
  });

  it("info steps take next; the last one completes the lesson", async () => {
    const c = guest();
    const r = await step(c, { lesson: 2, log: [] });
    const flour = r.tutorial.hl.tray[0];
    // Spotting: drop the flour by either egg (cells 14 and 27 on a 6-wide board).
    const log: unknown[] = [{ action: { type: "place", slot: flour, cell: 15 } }];
    const a = await step(c, { lesson: 2, log });
    expect(a.tutorial.next).toBe("Next lesson");
    log.push({ next: true });
    const b = await step(c, { lesson: 2, log });
    expect(b.complete).toBe(true);
    expectError(await c.post(TUT, { lesson: 99, log: [] }, dev()), 400);
  });

  it("an open picker names only what the player knows: unknown options carry no output", async () => {
    const c = guest();
    const lesson = (await step(c, { lesson: 0, log: [] })).tutorial.lessons.findIndex((l) => /promote/i.test(l));
    expect(lesson).toBeGreaterThan(0);
    const res = await c.post(TUT, { lesson, log: [{ action: { type: "promote", cell: 14 } }] }, dev());
    const r = expectContract("POST /api/combine/tutorial", res) as Tut;
    noSecrets(res);
    const choosing = (r.state as { choosing: { kind: string; options: { out: string | null; all: string[] }[] } }).choosing;
    expect(choosing.kind).toBe("outputs");
    expect(choosing.options.length).toBeGreaterThan(1);
    for (const o of choosing.options) expect(o).toEqual({ out: null, all: [] });
    // Nor anywhere else in the answer: no name of what the milk could become.
    expect(res.text).not.toMatch(/butter|cream/i);
  });
});

describe("GET /api/combine/tutorial-seen (T-0557)", () => {
  it("guests 401; the flag follows POST", async () => {
    expectError(await guest().get("/api/combine/tutorial-seen"), 401);
    const c = await user("tutorial-seen-get");
    expect(expectContract("GET /api/combine/tutorial-seen", await c.get("/api/combine/tutorial-seen")).seen).toBe(false);
    expectContract("POST /api/combine/tutorial-seen", await c.post("/api/combine/tutorial-seen", {}));
    expect(expectContract("GET /api/combine/tutorial-seen", await c.get("/api/combine/tutorial-seen")).seen).toBe(true);
  });
});

describe("runs are pinned to the content they start on (T-0767)", () => {
  it("a new run stores the bundle it plays on", async () => {
    const c = guest();
    const run = await start(c, { mode: "endless", theme: "everything" });
    const key = (await runRow(run.runId)).bundleKey;
    expect(key, "a new run is pinned").toMatch(/^[0-9a-f]{32}$/);
    const [stored] = await getDb()
      .select({ theme: schema.combineBundles.theme, mode: schema.combineBundles.mode })
      .from(schema.combineBundles)
      .where(eq(schema.combineBundles.key, key!));
    expect(stored).toEqual({ theme: "everything", mode: "endless" });

    // Content edits from other suites can land in between, so a second
    // run is only checked to be pinned, not to share this key.
    const d = guest();
    const other = await start(d, { mode: "endless", theme: "everything" });
    expect((await runRow(other.runId)).bundleKey).toMatch(/^[0-9a-f]{32}$/);

    // The pinned run answers and checkpoints on its bundle.
    const cp = await c.post(at(run.runId, "checkpoint"), { baseEventCount: run.eventCount, actions: [place(run.state)] });
    expect(cp.status, cp.text).toBe(200);
  });
});

describe("admin active runs (T-0775)", () => {
  it("lists a run in progress with its content, players by handle only; admin-only", async () => {
    const c = await user("active-runs-player");
    const run = await start(c, { mode: "endless", theme: "everything" });
    expectError(await c.get(ADMIN_ACTIVE), 403);
    expectError(await guest().get(ADMIN_ACTIVE), 401);

    const admin = await user("active-runs-admin");
    await makeAdmin(admin);
    const res = await admin.get(ADMIN_ACTIVE);
    expect(res.status, res.text).toBe(200);
    const { runs } = AdminActiveRuns.response.parse(res.json);
    const row = runs.find((r) => r.id === run.runId);
    expect(row).toMatchObject({ theme: "everything", mode: "endless", day: null, guest: false, staleEngine: false });
    expect(["current", "older"]).toContain(row!.content);
    // Handle only: no email or name anywhere in the response.
    expect(res.text).not.toMatch(/@made-of\.test|@example\./);

    // A pre-pinning run shows as unpinned.
    await getDb().update(schema.combineRuns).set({ bundleKey: null }).where(eq(schema.combineRuns.id, run.runId));
    const again = AdminActiveRuns.response.parse((await admin.get(ADMIN_ACTIVE)).json);
    expect(again.runs.find((r) => r.id === run.runId)!.content).toBe("unpinned");
  });
});
