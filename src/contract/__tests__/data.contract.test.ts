/**
 * Phase 3's data endpoints (T-0578): the Play tab (`/api/home`), the
 * leaderboard page's load (`/api/leaderboard`), the Link dailies by day
 * (`/api/link/daily`) and a saved Link result's rank
 * (`/api/link/daily/rank`), plus the thin active-runs summary.
 */

import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { isOpenDay, openDays, utcDayKey } from "@made-of/core/combine/daily-window";
import { ENGINE_VERSION } from "@/combine/engine";
import { getDb, schema } from "@/db/client";
import { cleanup, expectContract, expectError, guest, user, type Client } from "./harness";

const today = utcDayKey();
/** A long-past day no other suite writes Link results for. */
const QUIET_DAY = `2001-01-${String(1 + Math.floor(Math.random() * 28)).padStart(2, "0")}`;

const progressIds: string[] = [];
const runOwners = new Set<string>();

afterAll(async () => {
  await cleanup();
  const db = getDb();
  if (progressIds.length) await db.delete(schema.progress).where(inArray(schema.progress.id, progressIds));
  if (runOwners.size) await db.delete(schema.combineRuns).where(inArray(schema.combineRuns.ownerId, [...runOwners]));
});

async function userId(c: Client): Promise<string> {
  const [row] = await getDb()
    .select({ id: schema.authUser.id })
    .from(schema.authUser)
    .where(eq(schema.authUser.email, c.email!));
  return row.id;
}

/** A Link daily result for the user, as the finish route stores it. */
async function insertLinkResult(uid: string, day: string, result: Record<string, unknown>) {
  const id = `link:${uid}:${day}`;
  progressIds.push(id);
  await getDb()
    .insert(schema.progress)
    .values({
      id,
      userId: uid,
      kind: "link",
      ref: day,
      result: { day, moves: 5, par: 4, hints: 0, gaveUp: false, ranked: true, durationMs: 60_000, ...result },
    });
}

async function startRun(c: Client, body: Record<string, unknown>) {
  const res = await c.post("/api/combine/runs/start?view=thin", body);
  const run = expectContract("POST /api/combine/runs/start", res);
  const [row] = await getDb()
    .select({ ownerId: schema.combineRuns.ownerId })
    .from(schema.combineRuns)
    .where(eq(schema.combineRuns.id, run.runId));
  runOwners.add(row.ownerId);
  return run;
}

/** Keys a body must never carry: a run's seed or state, a puzzle's path. */
const SECRET_KEYS = /"(seed|state|stateJson|rng|path|route|manifest|answer)"\s*:/;

describe("GET /api/home", () => {
  it("guest: today's dailies, themes and starters; nothing of a player", async () => {
    const res = await guest().get("/api/home", { day: today });
    const home = expectContract("GET /api/home", res);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(home.day).toBe(today);
    expect(home.link).not.toBeNull();
    expect(home).toMatchObject({ linkResult: null, linkStreak: null, combineStreak: null, runs: [] });
    expect(home.combine.finished).toBeNull();
    expect(home.themes.length).toBeGreaterThan(0);
    expect(home.starters.length).toBeGreaterThan(0);
    // New this week (T-0795): always a list (seeded content is launch content).
    expect(Array.isArray(home.newItems)).toBe(true);
    expect(res.text).not.toMatch(SECRET_KEYS);
  });

  it("matches the Link daily and the themes the separate routes serve", async () => {
    const c = guest();
    const home = expectContract("GET /api/home", await c.get("/api/home", { day: today }));
    const link = expectContract("GET /api/link", await c.get("/api/link", { day: today }));
    expect(home.link).toEqual({ number: link.number, par: link.par, start: link.start, goal: link.goal });
    const themes = expectContract("GET /api/combine/themes", await c.get("/api/combine/themes"));
    expect(home.themes).toEqual(themes.themes);
  });

  it("explore picks carry the pictogram /api/pictograms/item serves (T-0712)", async () => {
    const c = guest();
    const home = expectContract("GET /api/home", await c.get("/api/home", { day: today }));
    for (const pick of home.explore) {
      const res = await c.get(`/api/pictograms/item/${encodeURIComponent(pick.name)}`);
      expect(res.status).toBe(200);
      expect(pick.pictogram).toBe((JSON.parse(res.text) as { svg: string | null }).svg);
    }
  });

  it("no day: the UTC day; a closed day is a 400", async () => {
    expect(expectContract("GET /api/home", await guest().get("/api/home")).day).toBe(today);
    expectError(await guest().get("/api/home", { day: "2001-01-01" }), 400);
  });

  it("a guest's active runs come back as summaries, never seed or state", async () => {
    const c = guest();
    const run = await startRun(c, { mode: "endless", theme: "everything" });
    const res = await c.get("/api/home", { day: today });
    const home = expectContract("GET /api/home", res);
    expect(home.runs).toContainEqual(
      expect.objectContaining({ runId: run.runId, mode: "endless", theme: "everything", engineVersion: ENGINE_VERSION }),
    );
    expect(res.text).not.toMatch(SECRET_KEYS);
  });

  it("signed in: the day's Link result and the streak", async () => {
    const c = await user("home");
    const uid = await userId(c);
    await insertLinkResult(uid, today, { moves: 4 });
    const home = expectContract("GET /api/home", await c.get("/api/home", { day: today }));
    expect(home.linkResult).toMatchObject({ day: today, moves: 4, gaveUp: false });
    expect(home.linkStreak?.current).toBeGreaterThanOrEqual(1);
    expect(home.combine.finished).toBe(false);
    expect(home.combineStreak).toEqual({ current: 0, best: 0 });
  });
});

describe("GET /api/link/daily", () => {
  it("every open day by default: ends and par, never the path", async () => {
    const res = await guest().get("/api/link/daily");
    const body = expectContract("GET /api/link/daily", res);
    const days = Object.keys(body.days);
    expect(days.length).toBeGreaterThan(0);
    for (const d of days) expect(isOpenDay(d)).toBe(true);
    expect(days.every((d) => openDays().includes(d))).toBe(true);
    expect(res.text).not.toMatch(SECRET_KEYS);
  });

  it("the same puzzle as GET /api/link for that day", async () => {
    const c = guest();
    const body = expectContract("GET /api/link/daily", await c.get("/api/link/daily", { days: today }));
    const link = expectContract("GET /api/link", await c.get("/api/link", { day: today }));
    expect(body.days[today]).toEqual({ number: link.number, par: link.par, start: link.start, goal: link.goal });
  });

  it("closed days are left out; a malformed one is a 400", async () => {
    const body = expectContract("GET /api/link/daily", await guest().get("/api/link/daily", { days: "2001-01-01" }));
    expect(body.days).toEqual({});
    expectError(await guest().get("/api/link/daily", { days: "yesterday" }), 400);
  });
});

describe("GET /api/link/daily/rank", () => {
  it("signed out: null", async () => {
    expect(expectContract("GET /api/link/daily/rank", await guest().get("/api/link/daily/rank", { day: today }))).toEqual({
      rank: null,
    });
  });

  it("the leaderboard's order: fewer moves first; give-ups and unranked solves don't count", async () => {
    const [a, b, gaveUp, unranked] = await Promise.all([
      user("rank-a"),
      user("rank-b"),
      user("rank-giveup"),
      user("rank-unranked"),
    ]);
    await insertLinkResult(await userId(a), QUIET_DAY, { moves: 3 });
    await insertLinkResult(await userId(b), QUIET_DAY, { moves: 6 });
    await insertLinkResult(await userId(gaveUp), QUIET_DAY, { moves: 1, gaveUp: true, ranked: false });
    await insertLinkResult(await userId(unranked), QUIET_DAY, { moves: 1, ranked: false });

    const rank = async (c: Client) =>
      expectContract("GET /api/link/daily/rank", await c.get("/api/link/daily/rank", { day: QUIET_DAY })).rank;
    expect(await rank(a)).toEqual({ position: 1, total: 2 });
    expect(await rank(b)).toEqual({ position: 2, total: 2 });
    expect(await rank(gaveUp)).toBeNull();
    expect(await rank(unranked)).toBeNull();
  });

  it("400 for a malformed day", async () => {
    expectError(await guest().get("/api/link/daily/rank", { day: "nope" }), 400);
  });
});

describe("GET /api/leaderboard", () => {
  it("guest: eight days, newest first, no handle", async () => {
    const res = await guest().get("/api/leaderboard");
    const body = expectContract("GET /api/leaderboard", res);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(body.handle).toBeNull();
    expect(body.today).toBe(today);
    const days = body.days.map((d) => d.day);
    expect([...days].sort().reverse()).toEqual(days);
    expect(days).toContain(today);
  });

  it("signed in with a handle: the viewer's handle", async () => {
    const c = await user("board");
    const suggested = expectContract("PATCH /api/account/handle", await c.req("PATCH", "/api/account/handle")).handle;
    expectContract("POST /api/account/handle", await c.post("/api/account/handle", { handle: suggested }));
    expect(expectContract("GET /api/leaderboard", await c.get("/api/leaderboard")).handle).toBe(suggested);
  });
});

describe("GET /api/combine/runs/active?view=thin", () => {
  it("summaries only: slot, score, moves and engine; never seed or state", async () => {
    const c = guest();
    const run = await startRun(c, { mode: "endless", theme: "everything" });
    const res = await c.get("/api/combine/runs/active", { view: "thin" });
    const body = expectContract("GET /api/combine/runs/active", res);
    expect(body.runs).toContainEqual({
      runId: run.runId,
      mode: "endless",
      theme: "everything",
      dailyKey: null,
      score: expect.any(Number),
      moves: expect.any(Number),
      found: null,
      of: null,
      engineVersion: ENGINE_VERSION,
      startedAt: run.startedAt,
      updatedAt: expect.any(String),
    });
    expect(res.text).not.toMatch(SECRET_KEYS);
  });

  it("a daily summary counts the core list", async () => {
    const c = guest();
    const status = expectContract("GET /api/combine/daily/status", await c.get("/api/combine/daily/status", { day: today }));
    const res = await c.post("/api/combine/runs/start?view=thin", { mode: "daily", theme: status.theme, dailyKey: today });
    // A day without a list can't start (409): nothing to count.
    if (res.status === 409) return;
    const run = expectContract("POST /api/combine/runs/start", res);
    const [row] = await getDb()
      .select({ ownerId: schema.combineRuns.ownerId })
      .from(schema.combineRuns)
      .where(eq(schema.combineRuns.id, run.runId));
    runOwners.add(row.ownerId);
    const body = expectContract("GET /api/combine/runs/active", await c.get("/api/combine/runs/active", { view: "thin" }));
    const mine = body.runs.find((r) => r.runId === run.runId) as { found: number | null; of: number | null };
    expect(mine.of).toBeGreaterThan(0);
    expect(mine.found).toBe(0);
  });
});

describe("run start carries the run's engine (T-0578)", () => {
  it("full and thin, new and resumed", async () => {
    const c = guest();
    const full = expectContract("POST /api/combine/runs/start", await c.post("/api/combine/runs/start", { mode: "endless", theme: "everything" }));
    expect(full.engineVersion).toBe(ENGINE_VERSION);
    const [row] = await getDb()
      .select({ ownerId: schema.combineRuns.ownerId })
      .from(schema.combineRuns)
      .where(eq(schema.combineRuns.id, full.runId));
    runOwners.add(row.ownerId);
    const thin = expectContract(
      "POST /api/combine/runs/start",
      await c.post("/api/combine/runs/start?view=thin", { mode: "endless", theme: "everything" }),
    );
    expect(thin).toMatchObject({ runId: full.runId, resumed: true, engineVersion: ENGINE_VERSION });
  });
});
