import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cleanup, expectRateLimit, expectContract, expectError, guest, user, type Client } from "./harness";

/** A day key `n` days from today (UTC; far enough out to be closed). */
function dayOffset(n: number): string {
  return new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
}

let today: { date: string; start: string; goal: string; par: number };

beforeAll(async () => {
  const body = expectContract("GET /api/link", await guest().get("/api/link"));
  today = { date: body.date, start: body.start.code, goal: body.goal.code, par: body.par };
});

afterAll(cleanup);

/** Follow hints from the start to the goal. Returns the path walked. */
async function solveWithHints(c: Client, date = today.date): Promise<string[]> {
  const path = [today.start];
  for (let i = 0; i < 40 && path.at(-1) !== today.goal; i++) {
    const from = path.at(-1)!;
    const hint = expectContract("POST /api/link/hint", await c.post("/api/link/hint", { from, date })).hint;
    expect(hint, "a hint while not at the goal").not.toBeNull();
    const move = expectContract("POST /api/link/move", await c.post("/api/link/move", { from, to: hint!.code, date }));
    expect(move.ok).toBe(true);
    path.push(hint!.code);
  }
  expect(path.at(-1)).toBe(today.goal);
  return path;
}

describe("Link daily", () => {
  it("serves today's puzzle", async () => {
    const body = expectContract("GET /api/link", await guest().get("/api/link", { day: today.date }));
    expect(body.start.code).not.toBe(body.goal.code);
  });

  it("refuses closed days and bad day keys", async () => {
    expectError(await guest().get("/api/link", { day: dayOffset(5) }), 400);
    expectError(await guest().get("/api/link", { day: "not-a-day" }), 400);
  });

  it("neighbours: one item's links, goal flagged", async () => {
    const body = expectContract(
      "POST /api/link/neighbours",
      await guest().post("/api/link/neighbours", { at: today.start, date: today.date }),
    );
    expect(body.arrived.code).toBe(today.start);
    expect(body.neighbours.length).toBeGreaterThan(0);
    expectError(await guest().post("/api/link/neighbours", { at: "nope" }), 400);
    expectError(await guest().post("/api/link/neighbours", { at: "zzzzzzzz" }), 404);
  });

  it("move: legal, not adjacent, closed day, bad input", async () => {
    const c = guest();
    const nb = expectContract("POST /api/link/neighbours", await c.post("/api/link/neighbours", { at: today.start }));
    const open = nb.neighbours.find((n) => !n.closed)!;
    const ok = expectContract("POST /api/link/move", await c.post("/api/link/move", { from: today.start, to: open.code }));
    expect(ok.ok).toBe(true);

    // The goal is never one step from the start in a daily.
    const far = expectContract("POST /api/link/move", await c.post("/api/link/move", { from: today.start, to: today.goal }));
    expect(far).toEqual({ ok: false, reason: "not_adjacent" });

    expectError(await c.post("/api/link/move", { from: today.start, to: open.code, date: dayOffset(5) }), 400);
    expectError(await c.post("/api/link/move", { from: today.start }), 400);
    expectError(await c.post("/api/link/move", "{not json"), 400);
  });

  it("hint: one step, and it is a neighbour of where you are", async () => {
    const c = guest();
    const hint = expectContract("POST /api/link/hint", await c.post("/api/link/hint", { from: today.start })).hint!;
    const nb = expectContract("POST /api/link/neighbours", await c.post("/api/link/neighbours", { at: today.start }));
    expect(nb.neighbours.map((n) => n.code)).toContain(hint.code);
    expectError(await c.post("/api/link/hint", { from: today.start, date: dayOffset(5) }), 400);
  });

  it("status: null signed out; bad day 400", async () => {
    expect(expectContract("GET /api/link/daily/status", await guest().get("/api/link/daily/status", { day: today.date }))).toEqual({
      result: null,
    });
    expectError(await guest().get("/api/link/daily/status", { day: "x" }), 400);
  });

  it("finish needs sign-in", async () => {
    expectError(await guest().post("/api/link/daily/finish", { day: today.date, path: [today.start, today.goal] }), 401);
  });

  it("signed in: solve, finish, status and leaderboard agree; moves and hints counted", async () => {
    const c = await user("link-solve");
    const path = await solveWithHints(c);
    const done = expectContract(
      "POST /api/link/daily/finish",
      await c.post("/api/link/daily/finish", { day: today.date, path }),
    ).result;
    expect(done).toMatchObject({
      day: today.date,
      gaveUp: false,
      ranked: true,
      par: today.par,
      moves: path.length - 1,
      hints: path.length - 1,
    });

    const status = expectContract("GET /api/link/daily/status", await c.get("/api/link/daily/status", { day: today.date }));
    expect(status.result).toEqual(done);

    // First result wins: a second finish returns the stored result.
    const again = expectContract("POST /api/link/daily/finish", await c.post("/api/link/daily/finish", { day: today.date, path }));
    expect(again.result).toEqual(done);

    const board = expectContract(
      "GET /api/link/daily/leaderboard",
      await guest().get("/api/link/daily/leaderboard", { day: today.date }),
    );
    expect(board.rows.some((r) => r.moves === done.moves && r.hints === done.hints)).toBe(true);
  });

  it("signed in: the score is the server's tally, undone moves included (T-0508)", async () => {
    const c = await user("link-tally");
    // Step out to a neighbour and back first: the final route doesn't show
    // those two moves, but the server counted them.
    const nb = expectContract("POST /api/link/neighbours", await c.post("/api/link/neighbours", { at: today.start }));
    const side = nb.neighbours.find((n) => !n.closed && !n.isGoal)!;
    for (const [from, to] of [[today.start, side.code], [side.code, today.start]]) {
      const m = expectContract("POST /api/link/move", await c.post("/api/link/move", { from, to, date: today.date }));
      expect(m.ok).toBe(true);
    }
    const path = await solveWithHints(c);
    const done = expectContract(
      "POST /api/link/daily/finish",
      await c.post("/api/link/daily/finish", { day: today.date, path }),
    ).result;
    expect(done).toMatchObject({ gaveUp: false, ranked: true, moves: path.length - 1 + 2, hints: path.length - 1 });
  });

  it("signed in partway: moves made signed out bank an unranked solve (T-0508)", async () => {
    const path = await solveWithHints(guest());
    const c = await user("link-late");
    // The first move is made signed out, so the server never counts it.
    const first = await c.req("POST", "/api/link/move", {
      body: { from: path[0], to: path[1], date: today.date },
      cookies: false,
    });
    expect(expectContract("POST /api/link/move", first).ok).toBe(true);
    for (let i = 1; i + 1 < path.length; i++) {
      const m = expectContract("POST /api/link/move", await c.post("/api/link/move", { from: path[i], to: path[i + 1], date: today.date }));
      expect(m.ok).toBe(true);
    }
    const done = expectContract(
      "POST /api/link/daily/finish",
      await c.post("/api/link/daily/finish", { day: today.date, path }),
    ).result;
    expect(done).toMatchObject({ gaveUp: false, ranked: false, moves: path.length - 1, hints: 0 });
    const status = expectContract("GET /api/link/daily/status", await c.get("/api/link/daily/status", { day: today.date }));
    expect(status.result).toEqual(done);
  });

  it("finish rejects a path that isn't a legal route", async () => {
    const c = await user("link-bad");
    expectError(await c.post("/api/link/daily/finish", { day: today.date, path: [today.start, today.goal] }), 422);
    expectError(await c.post("/api/link/daily/finish", { day: today.date, path: ["bad"] }), 400);
    expectError(await c.post("/api/link/daily/finish", { day: dayOffset(5), path: [today.start, today.goal] }), 400);
  });

  it("give up signed in: the result is recorded as given up, and a later finish can't undo it", async () => {
    const c = await user("link-giveup");
    const steps = expectContract("POST /api/link/giveup", await c.post("/api/link/giveup", {})).steps;
    expect(steps[0].code).toBe(today.start);
    expect(steps.at(-1)!.code).toBe(today.goal);
    expect(steps[0].edge).toBeNull();

    const status = expectContract("GET /api/link/daily/status", await c.get("/api/link/daily/status", { day: today.date }));
    expect(status.result?.gaveUp).toBe(true);

    const fin = expectContract(
      "POST /api/link/daily/finish",
      await c.post("/api/link/daily/finish", { day: today.date, path: steps.map((s) => s.code) }),
    );
    expect(fin.result).toMatchObject({ gaveUp: true, ranked: false });
  });

  it("give up refuses closed days", async () => {
    expectError(await guest().post("/api/link/giveup", { date: dayOffset(5) }), 400);
  });

  // T-0508: guests still see the way after giving up, so the answer can
  // leak through a give-up made without the session. Finishing with it
  // banks an unranked solve, never a clean one on the leaderboard.
  it("T-0508: a path learned from an anonymous give-up can't score a clean solve", async () => {
    const c = await user("link-leak");
    const steps = expectContract("POST /api/link/giveup", await c.req("POST", "/api/link/giveup", { body: {}, cookies: false })).steps;
    const res = await c.post("/api/link/daily/finish", { day: today.date, path: steps.map((s) => s.code) });
    const ok = res.status === 200 && (res.json as { result: { gaveUp: boolean; ranked: boolean } }).result.ranked === true;
    expect(ok, "finish accepted the leaked path as a clean solve").toBe(false);
    const fin = expectContract("POST /api/link/daily/finish", res).result;
    expect(fin).toMatchObject({ gaveUp: false, ranked: false, moves: steps.length - 1, hints: 0 });
  });

  it("leaderboard: bad day 400", async () => {
    expectError(await guest().get("/api/link/daily/leaderboard", { day: "2026-13-45x" }), 400);
  });

  it("rate limit: GET /api/link refuses past 30 a minute from one visitor", async () => {
    const c = guest();
    await expectRateLimit(() => c.get("/api/link"), 30);
  });
});

describe("Link free play", () => {
  it("starts with par only, never the path", async () => {
    const body = expectContract(
      "POST /api/link/freeplay/start",
      await guest().post("/api/link/freeplay/start", { start: today.start, goal: today.goal }),
    );
    expect(body.par).toBeGreaterThan(0);
  });

  it("refuses the same item, unknown and malformed codes", async () => {
    expectError(await guest().post("/api/link/freeplay/start", { start: today.start, goal: today.start }), 422);
    expectError(await guest().post("/api/link/freeplay/start", { start: today.start, goal: "zzzzzzzz" }), 404);
    expectError(await guest().post("/api/link/freeplay/start", { start: "x" }), 400);
  });

  it("refuses a closed hub at either end with 400 closed_hub (T-0556)", async () => {
    // Elements (tier F) are always closed hubs.
    const { results } = expectContract("GET /api/search", await guest().get("/api/search", { q: "hydrogen" }));
    const hub = results.find((r) => r.tier === "F")!.code;
    for (const pair of [
      { start: hub, goal: today.goal },
      { start: today.start, goal: hub },
    ]) {
      const res = await guest().post("/api/link/freeplay/start", pair);
      expectError(res, 400);
      expect(res.json).toEqual({ ok: false, error: "closed_hub" });
      const hint = await guest().post("/api/link/hint", { from: pair.start, free: pair });
      expectError(hint, 400);
      expect(hint.json).toEqual({ error: "closed_hub" });
    }
  });

  it("hints walk a free pair to the goal in exactly par (T-0556)", async () => {
    const free = { start: today.start, goal: today.goal };
    const { par } = expectContract("POST /api/link/freeplay/start", await guest().post("/api/link/freeplay/start", free));
    const c = guest();
    const path = [free.start];
    for (let i = 0; i < 40 && path.at(-1) !== free.goal; i++) {
      const hint = expectContract("POST /api/link/hint", await c.post("/api/link/hint", { from: path.at(-1), free })).hint;
      expect(hint).not.toBeNull();
      path.push(hint!.code);
    }
    expect(path.at(-1)).toBe(free.goal);
    expect(path.length - 1).toBe(par);
  });

  it("moves and hints work against a free puzzle", async () => {
    const free = { start: today.start, goal: today.goal };
    const hint = expectContract("POST /api/link/hint", await guest().post("/api/link/hint", { from: today.start, free })).hint;
    expect(hint).not.toBeNull();
    const move = expectContract("POST /api/link/move", await guest().post("/api/link/move", { from: today.start, to: hint!.code, free }));
    expect(move.ok).toBe(true);
  });
});
