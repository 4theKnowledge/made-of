/**
 * apps/server: the Link group (T-0548) against the in-memory snapshot.
 * The database is stubbed at its edges: the stored daily pair (generated
 * instead, as on a fresh day), the run tallies, the leaderboard query and
 * the session lookup (x-test-user stands in for a session cookie). The
 * contract suite plays real dailies over HTTP on :3000 and :4000.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { utcDayKey } from "@made-of/core/combine/daily-window";
import { setLiveSnapshotForTesting, type LiveSnapshot } from "@/graph/live";
import { generatePuzzle, nextHint } from "@/graph/link";
import { finishRun, linkResult, recordGiveUp, tallyHint, tallyMove } from "@/graph/link-runs";
import { resetAllLimiters } from "@/api/rate-limit";
import { createApp } from "./app";
import { buildFixture } from "./fixture";

vi.mock("@/lib/request-session", () => ({
  getSessionFor: vi.fn(),
  sessionUserId: vi.fn(async (h: Headers) => h.get("x-test-user")),
}));

vi.mock("@/graph/link-runs", () => ({
  tallyMove: vi.fn(),
  tallyHint: vi.fn(),
  recordGiveUp: vi.fn(),
  finishRun: vi.fn(),
  linkResult: vi.fn(),
}));

/** The daily is generated, not read from daily_puzzles; free play is real. */
vi.mock("@/graph/link-puzzle", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/graph/link-puzzle")>();
  const daily = (live: LiveSnapshot, day: string) => generatePuzzle(live.snapshot, live.closed, day);
  return {
    ...real,
    dailyPuzzleFor: vi.fn(async (live: LiveSnapshot, day: string) => daily(live, day)),
    resolvePuzzle: vi.fn(async (live: LiveSnapshot, body: Parameters<typeof real.resolvePuzzle>[1]) => {
      if (body?.free) return real.resolvePuzzle(live, body);
      const day = real.linkDayFor(body?.date);
      if (!day.ok) return { ok: false, status: 400, error: "closed_day" };
      const p = daily(live, day.day);
      return { ok: true, day: day.day, startId: p.startId, goalId: p.goalId, par: p.par };
    }),
  };
});

const boardRows: unknown[] = [];
vi.mock("@/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/db/client")>()),
  getDb: () => ({ execute: async () => ({ rows: boardRows }) }),
}));

let live: LiveSnapshot;
let ipCounter = 0;
const app = createApp();
const today = utcDayKey(new Date());

function send(
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  opts: { user?: string; ip?: string } = {},
) {
  const headers: Record<string, string> = {
    "cf-connecting-ip": opts.ip ?? `10.5.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`,
  };
  if (opts.user) headers["x-test-user"] = opts.user;
  if (body !== undefined) headers["content-type"] = "application/json";
  return app.request(path, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}
const get = (path: string, opts?: { user?: string; ip?: string }) => send("GET", path, undefined, opts);
const post = (path: string, body: unknown, opts?: { user?: string; ip?: string }) =>
  send("POST", path, body, opts);

/** A day key `n` days from today (UTC), closed when |n| >= 2. */
const dayOffset = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

let puzzle: { start: string; goal: string; startId: string; goalId: string; par: number };

beforeAll(() => {
  live = buildFixture();
  setLiveSnapshotForTesting(live);
  const p = generatePuzzle(live.snapshot, live.closed, today);
  const code = (id: string) => live.itemCodes.toCode(live.snapshot.nodes.get(id)!.slug)!;
  puzzle = { start: code(p.startId), goal: code(p.goalId), startId: p.startId, goalId: p.goalId, par: p.par };
});
afterAll(() => setLiveSnapshotForTesting(null));
afterEach(() => {
  resetAllLimiters();
  vi.clearAllMocks();
  boardRows.length = 0;
});

const codeOf = (id: string) => live.itemCodes.toCode(live.snapshot.nodes.get(id)!.slug)!;

/** Walk hints from the start to the goal. */
async function solve(opts: { user?: string; free?: boolean } = {}): Promise<string[]> {
  const ref = opts.free ? { free: { start: puzzle.start, goal: puzzle.goal } } : { date: today };
  const path = [puzzle.start];
  for (let i = 0; i < 40 && path.at(-1) !== puzzle.goal; i++) {
    const from = path.at(-1)!;
    const { hint } = (await (await post("/api/link/hint", { from, ...ref }, opts)).json()) as {
      hint: { code: string };
    };
    const move = (await (await post("/api/link/move", { from, to: hint.code, ...ref }, opts)).json()) as {
      ok: boolean;
      done: boolean;
    };
    expect(move.ok).toBe(true);
    path.push(hint.code);
    if (path.at(-1) === puzzle.goal) expect(move.done).toBe(true);
  }
  expect(path.at(-1)).toBe(puzzle.goal);
  return path;
}

describe("GET /api/link", () => {
  it("today's start, goal and par, codes only", async () => {
    const res = await get("/api/link");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown> & { start: { code: string }; goal: { code: string } };
    expect(body).toMatchObject({ date: today, par: puzzle.par });
    expect(body.start.code).toBe(puzzle.start);
    expect(body.goal.code).toBe(puzzle.goal);
    expect(Object.keys(body.start)).toEqual(["code", "name", "tier", "kind", "symbol"]);
    expect(JSON.stringify(body)).not.toContain(puzzle.startId);
    expect((await get(`/api/link?day=${today}`)).status).toBe(200);
  });

  it("closed days are refused", async () => {
    const res = await get(`/api/link?day=${dayOffset(5)}`);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "closed_day" });
    expect((await get("/api/link?day=nope")).status).toBe(400);
  });

  it("30 a minute per visitor", async () => {
    for (let i = 0; i < 30; i++) expect((await get("/api/link", { ip: "10.6.0.1" })).status).toBe(200);
    const res = await get("/api/link", { ip: "10.6.0.1" });
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeTruthy();
  });
});

describe("POST /api/link/neighbours", () => {
  it("one item's neighbours, hubs closed, goal flagged", async () => {
    const res = await post("/api/link/neighbours", { at: puzzle.start, date: today });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      arrived: { code: string };
      neighbours: { code: string; closed: boolean; isGoal: boolean }[];
    };
    expect(body.arrived.code).toBe(puzzle.start);
    const node = live.snapshot.nodes.get(puzzle.startId)!;
    expect(body.neighbours.map((n) => n.code)).toEqual(node.neighbours.map(codeOf));
    for (const [i, nb] of body.neighbours.entries()) {
      expect(nb.closed).toBe(live.closed.has(node.neighbours[i]) && node.neighbours[i] !== puzzle.goalId);
      expect(nb.isGoal).toBe(false);
    }
  });

  it("the goal is flagged and never closed", async () => {
    const goal = live.snapshot.nodes.get(puzzle.goalId)!;
    const before = goal.neighbours[0];
    const res = await post("/api/link/neighbours", { at: codeOf(before) });
    const body = (await res.json()) as { neighbours: { code: string; closed: boolean; isGoal: boolean }[] };
    expect(body.neighbours.find((n) => n.code === puzzle.goal)).toMatchObject({ isGoal: true, closed: false });
  });

  it("400 bad input, 404 unknown, 400 closed day", async () => {
    expect((await post("/api/link/neighbours", { at: "nope" })).status).toBe(400);
    expect((await post("/api/link/neighbours", "{not json")).status).toBe(400);
    expect((await post("/api/link/neighbours", { at: "aaaaaaaa" })).status).toBe(404);
    const closed = await post("/api/link/neighbours", { at: puzzle.start, date: dayOffset(5) });
    expect(closed.status).toBe(400);
    expect(await closed.json()).toEqual({ error: "closed_day" });
  });
});

describe("POST /api/link/move and /hint", () => {
  it("a hinted move is legal and closer; the goal can't be reached in one", async () => {
    const hintId = nextHint(live.snapshot, live.closed, puzzle.startId, puzzle.goalId)!;
    const res = await post("/api/link/move", { from: puzzle.start, to: codeOf(hintId) });
    const body = (await res.json()) as { ok: boolean; done: boolean; delta: string; arrived: { code: string } };
    expect(body).toMatchObject({ ok: true, done: false, delta: "closer" });
    expect(body.arrived.code).toBe(codeOf(hintId));
    expect(await (await post("/api/link/move", { from: puzzle.start, to: puzzle.goal })).json()).toEqual({
      ok: false,
      reason: "not_adjacent",
    });
  });

  it("a closed hub is refused by name", async () => {
    const node = live.snapshot.nodes.get(puzzle.startId)!;
    const hub = [...live.closed].find((id) => id !== puzzle.goalId && !node.neighbours.includes(id))!;
    const res = await post("/api/link/move", { from: puzzle.start, to: codeOf(hub) });
    expect(await res.json()).toEqual({ ok: false, reason: "closed", name: live.snapshot.nodes.get(hub)!.name });
  });

  it("a hint through a second recipe names the recipe", async () => {
    // An item with two recipes, and a parent only its second one uses: as a
    // free-play goal, the hint from the item is that parent, by recipe.
    let found: { from: string; goal: string; label: string } | null = null;
    for (const node of live.snapshot.nodes.values()) {
      if (node.recipes.length < 2 || live.closed.has(node.id)) continue;
      const primary = node.recipes[0].id;
      const viaOther = node.up.find(
        (e) =>
          e.recipeId &&
          e.recipeId !== primary &&
          !node.up.some((p) => p.id === e.id && (p.recipeId === primary || p.recipeId === null)),
      );
      const label = node.recipes.find((r) => r.id === viaOther?.recipeId)?.label;
      if (viaOther && label && !live.closed.has(viaOther.id)) {
        found = { from: codeOf(node.id), goal: codeOf(viaOther.id), label };
        break;
      }
    }
    expect(found, "the seed has a labelled second recipe").not.toBeNull();
    const res = await post("/api/link/hint", { from: found!.from, free: { start: found!.from, goal: found!.goal } });
    expect(await res.json()).toMatchObject({ hint: { code: found!.goal, recipeLabel: found!.label } });
  });

  it("no hint once you're at the goal", async () => {
    expect(await (await post("/api/link/hint", { from: puzzle.goal })).json()).toEqual({ hint: null });
  });

  it("400 bad input, 404 unknown, 400 closed day", async () => {
    expect((await post("/api/link/move", { from: puzzle.start })).status).toBe(400);
    expect((await post("/api/link/move", { from: puzzle.start, to: "x" })).status).toBe(400);
    expect((await post("/api/link/move", "{not json")).status).toBe(400);
    expect((await post("/api/link/move", { from: puzzle.start, to: "aaaaaaaa" })).status).toBe(404);
    expect((await post("/api/link/move", { from: puzzle.start, to: puzzle.goal, date: dayOffset(5) })).status).toBe(400);
    expect((await post("/api/link/hint", {})).status).toBe(400);
    expect((await post("/api/link/hint", { from: "aaaaaaaa" })).status).toBe(404);
    expect((await post("/api/link/hint", { from: puzzle.start, date: dayOffset(5) })).status).toBe(400);
  });

  it("signed in, daily: every move and hint is tallied for that player and day", async () => {
    const path = await solve({ user: "u1" });
    expect(tallyMove).toHaveBeenCalledTimes(path.length - 1);
    expect(tallyHint).toHaveBeenCalledTimes(path.length - 1);
    expect(vi.mocked(tallyMove).mock.calls.every(([u, d]) => u === "u1" && d === today)).toBe(true);
    expect(vi.mocked(tallyHint).mock.calls.every(([u, d]) => u === "u1" && d === today)).toBe(true);
  });

  it("signed out, or free play: nothing is tallied", async () => {
    await solve();
    await solve({ user: "u1", free: true });
    expect(tallyMove).not.toHaveBeenCalled();
    expect(tallyHint).not.toHaveBeenCalled();
  });

  it("an illegal move isn't tallied", async () => {
    await post("/api/link/move", { from: puzzle.start, to: puzzle.goal, date: today }, { user: "u1" });
    expect(tallyMove).not.toHaveBeenCalled();
  });

  it("120 moves a minute per visitor", async () => {
    const hint = codeOf(nextHint(live.snapshot, live.closed, puzzle.startId, puzzle.goalId)!);
    for (let i = 0; i < 120; i++) {
      expect((await post("/api/link/move", { from: puzzle.start, to: hint }, { ip: "10.6.0.2" })).status).toBe(200);
    }
    expect((await post("/api/link/move", { from: puzzle.start, to: hint }, { ip: "10.6.0.2" })).status).toBe(429);
  });
});

describe("POST /api/link/giveup", () => {
  it("the route start to goal; a signed-in daily records the give-up first", async () => {
    const res = await post("/api/link/giveup", {}, { user: "u2" });
    const { steps } = (await res.json()) as { steps: { code: string; edge: unknown }[] };
    expect(steps[0]).toMatchObject({ code: puzzle.start, edge: null });
    expect(steps.at(-1)!.code).toBe(puzzle.goal);
    expect(Object.keys(steps[0])).toEqual(["code", "name", "tier", "kind", "symbol", "edge"]);
    expect(recordGiveUp).toHaveBeenCalledWith("u2", today, puzzle.par);
  });

  it("signed out or free play: nothing recorded; closed days refused", async () => {
    expect((await post("/api/link/giveup", {})).status).toBe(200);
    expect((await post("/api/link/giveup", "{not json")).status).toBe(200);
    const free = await post("/api/link/giveup", { free: { start: puzzle.start, goal: puzzle.goal } }, { user: "u2" });
    const freeSteps = ((await free.json()) as { steps: { code: string }[] }).steps;
    expect([freeSteps[0].code, freeSteps.at(-1)!.code]).toEqual([puzzle.start, puzzle.goal]);
    expect(recordGiveUp).not.toHaveBeenCalled();
    expect((await post("/api/link/giveup", { date: dayOffset(5) })).status).toBe(400);
  });
});

describe("POST /api/link/freeplay/start", () => {
  it("par and both ends, never the path", async () => {
    const res = await post("/api/link/freeplay/start", { start: puzzle.start, goal: puzzle.goal });
    const body = (await res.json()) as { ok: boolean; par: number; start: { code: string }; goal: { code: string } };
    expect(body).toMatchObject({ ok: true, par: puzzle.par });
    expect(Object.keys(body)).toEqual(["ok", "par", "start", "goal"]);
    expect(body.goal.code).toBe(puzzle.goal);
  });

  it("refuses the same item, unknown and malformed codes", async () => {
    const same = await post("/api/link/freeplay/start", { start: puzzle.start, goal: puzzle.start });
    expect(same.status).toBe(422);
    expect(await same.json()).toEqual({ ok: false, error: "same_item" });
    expect((await post("/api/link/freeplay/start", { start: puzzle.start, goal: "aaaaaaaa" })).status).toBe(404);
    expect((await post("/api/link/freeplay/start", { start: puzzle.start })).status).toBe(400);
    expect((await post("/api/link/freeplay/start", { start: "x", goal: "y" })).status).toBe(400);
  });

  it("refuses a closed hub at either end with 400 closed_hub, on start and on every route (T-0556)", async () => {
    const hub = codeOf([...live.closed].find((id) => live.snapshot.nodes.get(id)!.tier !== "F")!);
    for (const pair of [
      { start: hub, goal: puzzle.goal },
      { start: puzzle.start, goal: hub },
    ]) {
      const res = await post("/api/link/freeplay/start", pair);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ ok: false, error: "closed_hub" });
      const hint = await post("/api/link/hint", { from: pair.start, free: pair });
      expect(hint.status).toBe(400);
      expect(await hint.json()).toEqual({ error: "closed_hub" });
    }
  });

  it("hints walk a free pair to the goal in exactly par, and the give-up route is par long (T-0556)", async () => {
    const start = await (await post("/api/link/freeplay/start", { start: puzzle.start, goal: puzzle.goal })).json();
    const path = await solve({ free: true });
    expect(path.length - 1).toBe((start as { par: number }).par);
    const steps = ((await (await post("/api/link/giveup", { free: { start: puzzle.start, goal: puzzle.goal } })).json()) as {
      steps: unknown[];
    }).steps;
    expect(steps.length - 1).toBe((start as { par: number }).par);
  });

  it("free-play errors on the move route", async () => {
    const res = await post("/api/link/move", { from: puzzle.start, to: puzzle.goal, free: { start: "x", goal: puzzle.goal } });
    expect(res.status).toBe(400);
    const unknown = await post("/api/link/hint", { from: puzzle.start, free: { start: "aaaaaaaa", goal: puzzle.goal } });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: "no_puzzle" });
  });
});

describe("POST /api/link/daily/finish", () => {
  const result = { day: "", moves: 7, par: 7, hints: 0, gaveUp: false, ranked: true, durationMs: 1000 };

  it("401 signed out, before anything else", async () => {
    const res = await post("/api/link/daily/finish", { day: today, path: [puzzle.start, puzzle.goal] });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
    expect(finishRun).not.toHaveBeenCalled();
  });

  it("stores through finishRun for the session's player", async () => {
    vi.mocked(finishRun).mockResolvedValue({ ok: true, result: { ...result, day: today } });
    const path = [puzzle.start, puzzle.goal];
    const res = await post("/api/link/daily/finish", { day: today, path }, { user: "u3" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ result: { ...result, day: today } });
    expect(finishRun).toHaveBeenCalledWith(live, "u3", today, path);
  });

  it("422 for a bad route, 400 for closed days and malformed paths", async () => {
    vi.mocked(finishRun).mockResolvedValue({ ok: false, error: "bad_path" });
    const bad = await post("/api/link/daily/finish", { day: today, path: [puzzle.start, puzzle.goal] }, { user: "u3" });
    expect(bad.status).toBe(422);
    expect(await bad.json()).toEqual({ error: "bad_path" });
    const u = { user: "u3" };
    expect((await post("/api/link/daily/finish", { path: [puzzle.start, puzzle.goal] }, u)).status).toBe(400);
    expect((await post("/api/link/daily/finish", { day: dayOffset(5), path: [puzzle.start, puzzle.goal] }, u)).status).toBe(400);
    expect((await post("/api/link/daily/finish", { day: today, path: ["bad"] }, u)).status).toBe(400);
    expect((await post("/api/link/daily/finish", { day: today, path: [puzzle.start, "x"] }, u)).status).toBe(400);
    expect((await post("/api/link/daily/finish", { day: today, path: Array(201).fill(puzzle.start) }, u)).status).toBe(400);
    expect((await post("/api/link/daily/finish", { day: today, path: "nope" }, u)).status).toBe(400);
    expect(finishRun).toHaveBeenCalledTimes(1);
  });
});

describe("GET /api/link/daily/status", () => {
  it("null signed out without a lookup; the stored result signed in", async () => {
    expect(await (await get(`/api/link/daily/status?day=${today}`)).json()).toEqual({ result: null });
    expect(linkResult).not.toHaveBeenCalled();
    vi.mocked(linkResult).mockResolvedValue(null);
    expect(await (await get(`/api/link/daily/status?day=${today}`, { user: "u4" })).json()).toEqual({ result: null });
    expect(linkResult).toHaveBeenCalledWith("u4", today);
  });

  it("400 for a bad day key", async () => {
    const res = await get("/api/link/daily/status?day=x");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "bad_request" });
    expect((await get("/api/link/daily/status")).status).toBe(400);
  });
});

describe("GET /api/link/daily/leaderboard", () => {
  it("handles and numbers only; implausible durations dropped", async () => {
    boardRows.push(
      { handle: "ada", moves: "7", par: 7, hints: 0, duration_ms: "65000" },
      { handle: null, moves: 9, par: "7", hints: "2", duration_ms: 25 * 3600_000 },
      { handle: "bo", moves: null, par: null, hints: null, duration_ms: null },
    );
    const res = await get(`/api/link/daily/leaderboard?day=${today}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      day: today,
      rows: [
        { handle: "ada", moves: 7, par: 7, hints: 0, durationMs: 65000 },
        { handle: null, moves: 9, par: 7, hints: 2, durationMs: null },
        { handle: "bo", moves: 0, par: 0, hints: 0, durationMs: null },
      ],
    });
  });

  it("400 for a bad day key", async () => {
    const res = await get("/api/link/daily/leaderboard?day=2026-13-45x");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid day" });
  });
});

describe("GET /api/link/daily (T-0578)", () => {
  it("every open day's puzzle by default: ends and par, never the path", async () => {
    const res = await get("/api/link/daily");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=60");
    const { days } = (await res.json()) as { days: Record<string, Record<string, unknown>> };
    expect(Object.keys(days)).toContain(today);
    expect(days[today]).toEqual({
      number: expect.any(Number),
      par: puzzle.par,
      start: expect.objectContaining({ code: puzzle.start }),
      goal: expect.objectContaining({ code: puzzle.goal }),
    });
    expect(Object.keys(days[today].start as object).sort()).toEqual(["code", "kind", "name", "symbol", "tier"]);
  });

  it("only the asked days that are open; closed and future ones are left out", async () => {
    const res = await get(`/api/link/daily?days=${today},${dayOffset(-5)},${dayOffset(5)}`);
    expect(res.status).toBe(200);
    expect(Object.keys(((await res.json()) as { days: object }).days)).toEqual([today]);
  });

  it("400 for a malformed day or too many", async () => {
    expect((await get("/api/link/daily?days=nope")).status).toBe(400);
    const many = Array.from({ length: 9 }, () => today).join(",");
    expect((await get(`/api/link/daily?days=${many}`)).status).toBe(400);
  });
});

describe("GET /api/link/daily/rank (T-0578)", () => {
  it("signed out: null, and no query", async () => {
    boardRows.push({ position: 1, total: 1 });
    const res = await get(`/api/link/daily/rank?day=${today}`);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toEqual({ rank: null });
  });

  it("signed in: the player's position and the day's total", async () => {
    boardRows.push({ position: "3", total: "12" });
    expect(await (await get(`/api/link/daily/rank?day=${today}`, { user: "u5" })).json()).toEqual({
      rank: { position: 3, total: 12 },
    });
  });

  it("no ranked solve: null; 400 for a bad day key", async () => {
    expect(await (await get(`/api/link/daily/rank?day=${today}`, { user: "u5" })).json()).toEqual({ rank: null });
    expect((await get("/api/link/daily/rank?day=x")).status).toBe(400);
  });
});
