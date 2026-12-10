import { randomUUID } from "node:crypto";
import { eq, like } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import { getDb, schema } from "@/db/client";
import { accountRoutes } from "../account";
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
/** Progress rows inserted as fixtures, removed in afterAll if still there. */
const progressIds: string[] = [];

afterAll(async () => {
  await cleanup();
  const db = getDb();
  await db.delete(schema.feedback).where(like(schema.feedback.url, `${FEEDBACK_MARK}%`));
  for (const id of progressIds) await db.delete(schema.progress).where(eq(schema.progress.id, id));
});

/** One finished Link daily for the user, written straight to `progress`. */
async function insertLinkResult(uid: string, day: string): Promise<string> {
  const id = `contract-${randomUUID()}`;
  progressIds.push(id);
  await getDb()
    .insert(schema.progress)
    .values({ id, userId: uid, kind: "link", ref: day, result: { moves: 4, par: 4, hints: 0, gaveUp: false } });
  return id;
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
    const progressId = await insertLinkResult(uid, "2026-01-02");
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

  // T-0510: Better Auth's cookie cache (src/lib/auth.ts:193, maxAge 5 min)
  // lets the deleted account's session_data cookie keep authenticating
  // after DELETE /api/account, until the cache expires. Expected to fail
  // until deletion invalidates or ignores the cached session.
  it.fails("T-0510: a deleted account's old session cookie no longer signs in", async () => {
    const c = await user("del-stale");
    expectContract("DELETE /api/account", await c.req("DELETE", "/api/account"));
    expectError(await c.get("/api/account/stats"), 401);
  });

  it("a deleted account's session cookie no longer signs in once the session cache is bypassed", async () => {
    const c = await user("del-stale-db");
    expectContract("DELETE /api/account", await c.req("DELETE", "/api/account"));
    // Only the session token, as a client without the cache cookie sends it.
    const token = (c as unknown as { cookies: Map<string, string> }).cookies.get("madeof.session_token");
    expect(token, "dev login set a session token").toBeTruthy();
    const res = await c.req("GET", "/api/account/stats", {
      cookies: false,
      headers: { cookie: `madeof.session_token=${token}` },
    });
    expectError(res, 401);
  });

  // T-0509: `progress` (and `combine_runs`) key on the user id with no FK
  // to "user" (src/db/schema.ts:567, :842), and DELETE /api/account
  // (src/app/api/account/route.ts:15) only deletes the user row. A deleted
  // player's game results stay behind under their id. Expected to fail
  // until deletion removes them.
  it.fails("T-0509: deleting the account removes the player's game results", async () => {
    const { c, uid } = await playerWithData("del-progress");
    expectContract("DELETE /api/account", await c.req("DELETE", "/api/account"));
    const left = await getDb().select().from(schema.progress).where(eq(schema.progress.userId, uid));
    expect(left).toHaveLength(0);
  });
});
