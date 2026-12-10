import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { and, eq, inArray, like, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import { getDb, schema } from "@/db/client";
import { accountRoutes } from "@made-of/contract/account";
import { cleanup, expectContract, expectError, expectRateLimit, guest, user, type Client, type Res } from "./harness";

/** The Better Auth user id behind a signed-in client. */
async function userId(c: Client): Promise<string> {
  const [row] = await getDb()
    .select({ id: schema.authUser.id })
    .from(schema.authUser)
    .where(eq(schema.authUser.email, c.email!));
  return row.id;
}

/** Any email-looking string in a body. */
const EMAIL = /[^\s"@]+@[^\s"@]+\.[a-z]{2,}/i;

/** Feedback rows these tests create carry this URL prefix, for cleanup. */
const FEEDBACK_MARK = `contract-account://${randomUUID().slice(0, 8)}`;
/**
 * Progress fixtures carry this in `result.mark`, so afterAll can find them
 * even after account deletion has given them a new id and no user.
 */
const PROGRESS_MARK = `contract-account-${randomUUID().slice(0, 8)}`;
const marked = sql`${schema.progress.result}->>'mark' = ${PROGRESS_MARK}`;
/** Combine run owners (user or anon ids) these tests insert runs for. */
const runOwners = new Set<string>();

afterAll(async () => {
  await cleanup();
  const db = getDb();
  await db.delete(schema.feedback).where(like(schema.feedback.url, `${FEEDBACK_MARK}%`));
  await db.delete(schema.progress).where(marked);
  if (runOwners.size) await db.delete(schema.combineRuns).where(inArray(schema.combineRuns.ownerId, [...runOwners]));
});

/** One finished Link daily for the user, written straight to `progress`. */
async function insertLinkResult(
  uid: string,
  day: string,
  { id = `contract-${randomUUID()}`, extra = {} }: { id?: string; extra?: Record<string, unknown> } = {},
): Promise<string> {
  await getDb()
    .insert(schema.progress)
    .values({
      id,
      userId: uid,
      kind: "link",
      ref: day,
      result: { mark: PROGRESS_MARK, moves: 4, par: 4, hints: 0, gaveUp: false, ...extra },
    });
  return id;
}

/** Marked fixtures with this `result.tag`. */
const tagged = (tag: string) => and(marked, sql`${schema.progress.result}->>'tag' = ${tag}`);

/** An unfinished endless Combine run for the owner. */
async function insertRun(ownerKind: "user" | "anon", ownerId: string): Promise<string> {
  runOwners.add(ownerId);
  const [row] = await getDb()
    .insert(schema.combineRuns)
    .values({ ownerKind, ownerId, mode: "endless", theme: "everything", seed: 1, stateJson: {} })
    .returning({ id: schema.combineRuns.id });
  return row.id;
}

/** The orphan cleanup migration, statement by statement. */
async function runOrphanMigration(): Promise<void> {
  const file = fileURLToPath(new URL("../../../drizzle/0036_anonymise_deleted_players.sql", import.meta.url));
  for (const stmt of readFileSync(file, "utf8").split("--> statement-breakpoint")) {
    await getDb().execute(sql.raw(stmt));
  }
}

describe("sign-in required", () => {
  it("every account route is 401 signed out", async () => {
    const c = guest();
    expectError(await c.req("DELETE", "/api/account"), 401);
    expectError(await c.post("/api/account/handle", { handle: "brave-otter" }), 401);
    expectError(await c.req("PATCH", "/api/account/handle"), 401);
    expectError(await c.get("/api/account/notifications"), 401);
    expectError(
      await c.req("PUT", "/api/account/notifications", {
        body: { kind: "daily_reminder", channel: "email", enabled: false },
      }),
      401,
    );
    expectError(await c.get("/api/account/stats"), 401);
    expectError(await c.post("/api/account/timezone", { timezone: "Europe/London" }), 401);
    expectError(await c.get("/api/account/collections"), 401);
    expectError(await c.get("/api/account/combine"), 401);
  });
});

describe("handle", () => {
  it("reroll suggests a well-formed handle; claim locks it, lowercased and trimmed", async () => {
    const a = await user("handle-a");
    const suggested = expectContract("PATCH /api/account/handle", await a.req("PATCH", "/api/account/handle")).handle;
    const claimed = expectContract(
      "POST /api/account/handle",
      await a.post("/api/account/handle", { handle: `  ${suggested.toUpperCase()} ` }),
    );
    expect(claimed.handle).toBe(suggested);
    const [row] = await getDb()
      .select({ handle: schema.authUser.handle, lockedAt: schema.authUser.handleLockedAt })
      .from(schema.authUser)
      .where(eq(schema.authUser.email, a.email!));
    expect(row.handle).toBe(suggested);
    expect(row.lockedAt).not.toBeNull();
  });

  it("refuses malformed handles and words outside the lists", async () => {
    const c = await user("handle-bad");
    for (const handle of ["", "brave", "brave otter", "brave-otter-x", "brave_otter", "abc-xyz", "brave-brave"]) {
      expectError(await c.post("/api/account/handle", { handle }), 400);
    }
    expectError(await c.post("/api/account/handle", { handle: 42 }), 400);
    expectError(await c.post("/api/account/handle", {}), 400);
    expectError(await c.post("/api/account/handle", "{not json"), 400);
  });

  it("a handle someone else holds is 409 taken", async () => {
    const a = await user("handle-own");
    const b = await user("handle-rival");
    const h = expectContract("PATCH /api/account/handle", await a.req("PATCH", "/api/account/handle")).handle;
    expectContract("POST /api/account/handle", await a.post("/api/account/handle", { handle: h }));
    const res = await b.post("/api/account/handle", { handle: h });
    expectError(res, 409);
    expect((res.json as { error: string }).error).toMatch(/taken/i);
  });

  it("is permanent: once locked, no second claim and no reroll", async () => {
    const a = await user("handle-lock");
    const b = await user("handle-other");
    const h = expectContract("PATCH /api/account/handle", await a.req("PATCH", "/api/account/handle")).handle;
    expectContract("POST /api/account/handle", await a.post("/api/account/handle", { handle: h }));

    // Claiming any other valid handle now is refused as locked.
    const other = expectContract("PATCH /api/account/handle", await b.req("PATCH", "/api/account/handle")).handle;
    const again = await a.post("/api/account/handle", { handle: other });
    expectError(again, 409);
    expect((again.json as { error: string }).error).toMatch(/locked/i);
    expectError(await a.req("PATCH", "/api/account/handle"), 409);

    const [row] = await getDb()
      .select({ handle: schema.authUser.handle })
      .from(schema.authUser)
      .where(eq(schema.authUser.email, a.email!));
    expect(row.handle).toBe(h);
  });
});

describe("notifications", () => {
  it("defaults, then an explicit choice round-trips", async () => {
    const c = await user("notif");
    const start = expectContract("GET /api/account/notifications", await c.get("/api/account/notifications"));
    expect(start.prefs).toHaveLength(1);
    expect(start.prefs[0]).toMatchObject({ kind: "daily_reminder", channel: "email", isDefault: true });

    const off = expectContract(
      "PUT /api/account/notifications",
      await c.req("PUT", "/api/account/notifications", {
        body: { kind: "daily_reminder", channel: "email", enabled: false },
      }),
    );
    expect(off.prefs[0]).toEqual({ kind: "daily_reminder", channel: "email", enabled: false, isDefault: false });
    expect(expectContract("GET /api/account/notifications", await c.get("/api/account/notifications"))).toEqual(off);

    const on = expectContract(
      "PUT /api/account/notifications",
      await c.req("PUT", "/api/account/notifications", {
        body: { kind: "daily_reminder", channel: "email", enabled: true },
      }),
    );
    expect(on.prefs[0]).toEqual({ kind: "daily_reminder", channel: "email", enabled: true, isDefault: false });
  });

  it("refuses unknown kinds and channels, non-boolean enabled, bad JSON", async () => {
    const c = await user("notif-bad");
    const put = (body: unknown) => c.req("PUT", "/api/account/notifications", { body });
    expectError(await put({ kind: "weekly_digest", channel: "email", enabled: false }), 400);
    expectError(await put({ kind: "daily_reminder", channel: "push", enabled: false }), 400);
    expectError(await put({ kind: "daily_reminder", channel: "email", enabled: "no" }), 400);
    expectError(await put({ kind: "daily_reminder", channel: "email" }), 400);
    expectError(await put("{not json"), 400);
    // Nothing was stored.
    const after = expectContract("GET /api/account/notifications", await c.get("/api/account/notifications"));
    expect(after.prefs[0].isDefault).toBe(true);
  });

  it("rate limit: settings writes refuse past 20 a minute per player", async () => {
    const c = await user("notif-limit");
    await expectRateLimit(
      () =>
        c.req("PUT", "/api/account/notifications", {
          body: { kind: "daily_reminder", channel: "email", enabled: false },
        }),
      20,
    );
    // Timezone shares the per-player bucket.
    expect((await c.post("/api/account/timezone", { timezone: "Europe/London" })).status).toBe(429);
  });
});

describe("stats", () => {
  it("a new player's stats are all zero and carry nothing personal", async () => {
    const c = await user("stats-new");
    const res = await c.get("/api/account/stats");
    const body = expectContract("GET /api/account/stats", res);
    expect(body.link).toEqual({
      played: 0,
      solved: 0,
      gaveUp: 0,
      atPar: 0,
      noHints: 0,
      currentStreak: 0,
      bestStreak: 0,
      avgOverPar: null,
    });
    expect(body.combine.totalDiscovered).toBe(0);
    expect(body.combine.firstEver).toBeNull();
    expect(body.craft.totalSolves).toBe(0);
    expect(res.text).not.toMatch(EMAIL);
  });

  it("counts the player's own results, and only theirs", async () => {
    const c = await user("stats-own");
    const other = await user("stats-other");
    const today = new Date().toISOString().slice(0, 10);
    await insertLinkResult(await userId(c), today);
    await insertLinkResult(await userId(other), today);
    await insertLinkResult(await userId(other), "2026-01-01");

    const res = await c.get("/api/account/stats");
    const body = expectContract("GET /api/account/stats", res);
    expect(body.link).toMatchObject({ played: 1, solved: 1, atPar: 1, noHints: 1, currentStreak: 1, avgOverPar: 0 });
    expect(res.text).not.toMatch(EMAIL);
    expect(res.text).not.toContain(await userId(other));
  });
});

describe("account pages (T-0560)", () => {
  it("a new player's collections and run history are empty", async () => {
    const c = await user("pages-new");
    const col = expectContract("GET /api/account/collections", await c.get("/api/account/collections"));
    expect(col.endless).toEqual({ total: 0, byTier: { F: 0, N: 0, M: 0, C: 0, P: 0, S: 0 }, items: [] });
    expect(col.daily.total).toBe(0);
    const runs = expectContract("GET /api/account/combine", await c.get("/api/account/combine"));
    expect(runs).toMatchObject({ leaderboard: null, themes: [], runs: [] });
    expect(runs.bests).toMatchObject({ bestScoreEver: 0, totalRuns: 0, byTheme: [], byFastTheme: [] });
  });

  it("the caller's own discoveries and finished runs only; live items only; no run state", async () => {
    const c = await user("pages-own");
    const other = await user("pages-other");
    const [uid, otherId] = [await userId(c), await userId(other)];
    const db = getDb();
    const [liveItem, otherLive] = await db
      .select({ id: schema.items.id, slug: schema.items.slug })
      .from(schema.items)
      .where(eq(schema.items.status, "live"))
      .limit(2);
    const [hidden] = await db
      .select({ id: schema.items.id, slug: schema.items.slug })
      .from(schema.items)
      .where(sql`${schema.items.status} <> 'live'`)
      .limit(1);
    await db.insert(schema.combineDiscoveries).values([
      { userId: uid, itemId: liveItem.id, scope: "endless" },
      { userId: uid, itemId: liveItem.id, scope: "daily" },
      ...(hidden ? [{ userId: uid, itemId: hidden.id, scope: "endless" as const }] : []),
      { userId: otherId, itemId: otherLive.id, scope: "endless" },
    ]);
    const day = "2026-01-03";
    const runRow = (owner: string, result: Record<string, unknown>) => ({
      id: `contract-${randomUUID()}`,
      userId: owner,
      kind: "combine",
      ref: "everything",
      result: { mark: PROGRESS_MARK, tag: "pages", ...result },
    });
    await db.insert(schema.progress).values([
      runRow(uid, { score: 120, made: 9, mode: "endless", chapter: 2, season: 1, scoreSeason: 1000, engineVersion: 1 }),
      runRow(uid, { score: 80, made: 6, mode: "daily", daily: day, manifestFound: 5, manifestSize: 5, turns: 20 }),
      runRow(otherId, { score: 999, made: 50, mode: "endless" }),
    ]);
    await insertRun("user", uid); // an unfinished run: never listed

    const colRes = await c.get("/api/account/collections");
    const col = expectContract("GET /api/account/collections", colRes);
    expect(col.endless.items.map((i) => i.slug)).toEqual([liveItem.slug]);
    expect(col.endless.total).toBe(1);
    expect(col.daily.items.map((i) => i.slug)).toEqual([liveItem.slug]);
    expect(col.endless.items[0].code).toMatch(/^[0-9a-hjkmnp-tv-z]{8}$/);
    if (otherLive.slug !== liveItem.slug) expect(colRes.text).not.toContain(otherLive.slug);
    expect(colRes.text).not.toMatch(EMAIL);

    const runsRes = await c.get("/api/account/combine");
    const runs = expectContract("GET /api/account/combine", runsRes);
    expect(runs.runs.map((r) => [r.mode, r.score])).toEqual(
      expect.arrayContaining([
        ["endless", 120],
        ["daily", 80],
      ]),
    );
    expect(runs.runs).toHaveLength(2);
    expect(runs.leaderboard).toEqual({ day, theme: "everything", themeLabel: expect.any(String) });
    expect(runs.themes.map((t) => t.code)).toEqual(["everything"]);
    expect(runs.bests.bestScoreEver).toBe(120);
    for (const key of ["seed", "rng", "stateJson", "season", "engineVersion"]) expect(runsRes.text).not.toContain(`"${key}"`);
    expect(runsRes.text).not.toMatch(EMAIL);
  });
});

describe("timezone", () => {
  it("stores a valid IANA zone", async () => {
    const c = await user("tz");
    expectContract("POST /api/account/timezone", await c.post("/api/account/timezone", { timezone: " Australia/Perth " }));
    const [row] = await getDb()
      .select({ tz: schema.authUser.timezone })
      .from(schema.authUser)
      .where(eq(schema.authUser.email, c.email!));
    expect(row.tz).toBe("Australia/Perth");
  });

  it("refuses unknown zones, wrong types, over-long strings, bad JSON", async () => {
    const c = await user("tz-bad");
    for (const timezone of ["Mars/Olympus_Mons", "", "   ", 10, null, `Europe/${"x".repeat(64)}`]) {
      expectError(await c.post("/api/account/timezone", { timezone }), 400);
    }
    expectError(await c.post("/api/account/timezone", {}), 400);
    expectError(await c.post("/api/account/timezone", "{not json"), 400);
  });
});

describe("delete account", () => {
  /** A player with a handle, settings, a timezone, feedback and a result. */
  async function playerWithData(tag: string) {
    const c = await user(tag);
    const uid = await userId(c);
    const h = expectContract("PATCH /api/account/handle", await c.req("PATCH", "/api/account/handle")).handle;
    expectContract("POST /api/account/handle", await c.post("/api/account/handle", { handle: h }));
    expectContract(
      "PUT /api/account/notifications",
      await c.req("PUT", "/api/account/notifications", {
        body: { kind: "daily_reminder", channel: "email", enabled: false },
      }),
    );
    expectContract("POST /api/account/timezone", await c.post("/api/account/timezone", { timezone: "Europe/Paris" }));
    const fb = await c.post("/api/feedback", { type: "other", payload: { note: "contract" }, url: `${FEEDBACK_MARK}/del` });
    expect(fb.status).toBe(201);
    const feedbackId = (fb.json as { id: string }).id;
    const progressId = await insertLinkResult(uid, "2026-01-02", { extra: { tag } });
    return { c, uid, handle: h, feedbackId, progressId };
  }

  it("removes the user, its sessions and settings; frees the handle; keeps feedback unattributed", async () => {
    const { c, uid, handle, feedbackId } = await playerWithData("del");
    // Through the route itself (not c.deleteAccount) so the jar keeps the old cookies.
    expectContract("DELETE /api/account", await c.req("DELETE", "/api/account"));

    const db = getDb();
    expect(await db.select().from(schema.authUser).where(eq(schema.authUser.id, uid))).toHaveLength(0);
    expect(await db.select().from(schema.authSession).where(eq(schema.authSession.userId, uid))).toHaveLength(0);
    expect(await db.select().from(schema.authAccount).where(eq(schema.authAccount.userId, uid))).toHaveLength(0);
    expect(
      await db.select().from(schema.notificationPrefs).where(eq(schema.notificationPrefs.userId, uid)),
    ).toHaveLength(0);
    const [fb] = await db.select({ userId: schema.feedback.userId }).from(schema.feedback).where(eq(schema.feedback.id, feedbackId));
    expect(fb.userId).toBeNull();

    // The handle is free for someone else.
    const next = await user("del-heir");
    expectContract("POST /api/account/handle", await next.post("/api/account/handle", { handle }));
  });

  // T-0510: Better Auth's cookie cache used to trust a signed session_data
  // cookie for 5 minutes without a DB read, so a deleted account kept
  // working wherever its cookies were. The cache is off (src/lib/auth.ts),
  // so a copy of the cookies taken before the delete (another device, or
  // this one ignoring the response) is refused at once; and the delete
  // response expires this device's cookies.
  it("T-0510: a deleted account's old session cookies no longer sign in, anywhere", async () => {
    const c = await user("del-stale");
    const jar = (c as unknown as { cookies: Map<string, string> }).cookies;
    const before = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    expect(before, "dev login set a session cookie").toMatch(/madeof\.session_token=/);
    expectContract("GET /api/account/stats", await c.get("/api/account/stats"));

    const del = await c.req("DELETE", "/api/account");
    expectContract("DELETE /api/account", del);
    // This device: every Better Auth session cookie is expired.
    const expired = del.headers
      .getSetCookie()
      .filter((line) => /max-age=0\b/i.test(line))
      .map((line) => line.slice(0, line.indexOf("=")));
    expect(expired).toEqual(expect.arrayContaining(["madeof.session_token", "madeof.session_data"]));
    expect(jar.has("madeof.session_token")).toBe(false);
    expectError(await c.get("/api/account/stats"), 401);

    // Elsewhere: the same cookies, replayed as they were before the delete.
    const stale = (path: string) => c.req("GET", path, { cookies: false, headers: { cookie: before } });
    expectError(await stale("/api/account/stats"), 401);
    expect((await stale("/api/auth/get-session")).json).toBeNull();
  });

  // T-0509: scores are kept with nothing linking them to the player and
  // drop off the leaderboards; runs, collection and Link tallies go.
  it("T-0509: deleting the account removes the player's game results", async () => {
    const { c, uid, handle, progressId } = await playerWithData("del-progress");
    const db = getDb();
    const day = "2026-01-02"; // the day playerWithData's Link result is for
    const email = c.email!;
    // A finished Combine daily (with identifying keys a writer shouldn't
    // add, to prove they're stripped), an unfinished run, a discovery and
    // a Link tally.
    await db.insert(schema.progress).values({
      id: randomUUID(),
      userId: uid,
      kind: "combine",
      ref: "everything",
      result: { mark: PROGRESS_MARK, tag: "del-progress", daily: day, manifestFound: 5, manifestSize: 5, turns: 20, score: 100, handle, email },
    });
    await insertRun("user", uid);
    const [item] = await db.select({ id: schema.items.id }).from(schema.items).limit(1);
    await db.insert(schema.combineDiscoveries).values({ userId: uid, itemId: item.id });
    await db.insert(schema.linkRuns).values({ userId: uid, day });

    const boards = async () => [
      (await guest().get("/api/combine/daily/leaderboard", { day })).text,
      (await guest().get("/api/link/daily/leaderboard", { day })).text,
    ];
    for (const board of await boards()) expect(board).toContain(handle);

    expectContract("DELETE /api/account", await c.req("DELETE", "/api/account"));

    expect(await db.select().from(schema.progress).where(eq(schema.progress.userId, uid))).toHaveLength(0);
    // The Link result id embedded the user id; it's gone too.
    expect(await db.select().from(schema.progress).where(eq(schema.progress.id, progressId))).toHaveLength(0);
    const kept = await db.select().from(schema.progress).where(tagged("del-progress"));
    expect(kept.map((r) => r.kind).sort()).toEqual(["combine", "link"]);
    for (const row of kept) {
      expect(row.userId).toBeNull();
      expect(row.id).toMatch(/^anon:/);
      const text = JSON.stringify(row);
      expect(text).not.toContain(uid);
      expect(text).not.toContain(handle);
      expect(text).not.toContain(email);
    }
    expect(kept.find((r) => r.kind === "combine")!.result).toMatchObject({ score: 100, turns: 20 });

    expect(
      await db
        .select()
        .from(schema.combineRuns)
        .where(and(eq(schema.combineRuns.ownerKind, "user"), eq(schema.combineRuns.ownerId, uid))),
    ).toHaveLength(0);
    expect(await db.select().from(schema.combineDiscoveries).where(eq(schema.combineDiscoveries.userId, uid))).toHaveLength(0);
    expect(await db.select().from(schema.linkRuns).where(eq(schema.linkRuns.userId, uid))).toHaveLength(0);

    for (const board of await boards()) expect(board).not.toContain(handle);
  });
});

describe("orphan cleanup migration (0036)", () => {
  it("anonymises results and deletes runs left by accounts deleted before T-0509, and is idempotent", async () => {
    const db = getDb();
    const ghost = `contract-ghost-${randomUUID()}`;
    const live = await user("orphan-live");
    const liveId = await userId(live);
    const day = "2026-01-03";
    const ghostResult = await insertLinkResult(ghost, day, {
      id: `link:${ghost}:${day}`,
      extra: { tag: "ghost", handle: "old-name" },
    });
    const liveResult = await insertLinkResult(liveId, day);
    const ghostRun = await insertRun("user", ghost);
    const anonRun = await insertRun("anon", ghost);
    const liveRun = await insertRun("user", liveId);

    await runOrphanMigration();
    await runOrphanMigration();

    expect(await db.select().from(schema.progress).where(eq(schema.progress.userId, ghost))).toHaveLength(0);
    expect(await db.select().from(schema.progress).where(eq(schema.progress.id, ghostResult))).toHaveLength(0);
    const kept = await db.select().from(schema.progress).where(tagged("ghost"));
    expect(kept).toHaveLength(1);
    expect(kept[0].userId).toBeNull();
    expect(kept[0].id).toMatch(/^anon:/);
    expect(kept[0].result).toEqual({ mark: PROGRESS_MARK, tag: "ghost", moves: 4, par: 4, hints: 0, gaveUp: false });

    // A live player's result and run are untouched.
    const [mine] = await db.select().from(schema.progress).where(eq(schema.progress.id, liveResult));
    expect(mine.userId).toBe(liveId);

    const runs = await db
      .select({ id: schema.combineRuns.id })
      .from(schema.combineRuns)
      .where(inArray(schema.combineRuns.id, [ghostRun, anonRun, liveRun]));
    // Anonymous runs are keyed on a cookie id, not a user: they stay.
    expect(runs.map((r) => r.id).sort()).toEqual([anonRun, liveRun].sort());
  });
});
