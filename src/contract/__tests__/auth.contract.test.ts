/**
 * Sign-in core (T-0577): anonymous accounts, email codes, and the merge
 * when an anonymous player signs in. Better Auth's own routes
 * (/api/auth/*) are exempt from the contract registry, so these pin the
 * behaviour the app relies on rather than a schema.
 *
 * Anonymous accounts sit behind ANON_ACCOUNTS_ENABLED. The suite probes the
 * server once and runs the flag-on or the flag-off half; .env.local and CI
 * turn it on, so the flag-off half runs where it's unset (and as unit tests,
 * src/lib/anon-accounts.test.ts).
 */

import { randomBytes, randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb, schema } from "@/db/client";
import { cleanup, expectContract, expectError, guest, user, type Client } from "./harness";

const ORIGIN = (process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(/\/$/, "");
const DEV_KEY = process.env.DEV_LOGIN_KEY ?? "";
const ANON = "/api/auth/sign-in/anonymous";
const SESSION = "/api/auth/get-session";
const REQUEST = "/api/sign-in/request";
const VERIFY = "/api/auth/sign-in/email-otp";

/** Better Auth wants an Origin on cookie-carrying writes (its CSRF check). */
const authHeaders = { origin: ORIGIN };

/** User ids the tests made (anonymous ones are never signed in by email, so
 *  the harness's cleanup doesn't know them). */
const madeUsers = new Set<string>();
const madeCodes = new Set<string>();

let flagOn = false;

beforeAll(async () => {
  const res = await guest().post(ANON, {}, authHeaders);
  flagOn = res.status === 200;
  const id = (res.json as { user?: { id?: string } } | undefined)?.user?.id;
  if (id) madeUsers.add(id);
});

afterAll(async () => {
  await cleanup();
  const db = getDb();
  if (madeUsers.size) {
    const ids = [...madeUsers];
    await db.delete(schema.combineRuns).where(inArray(schema.combineRuns.ownerId, ids));
    await db.delete(schema.progress).where(inArray(schema.progress.userId, ids));
    await db.delete(schema.authUser).where(inArray(schema.authUser.id, ids));
  }
  if (madeCodes.size) await db.delete(schema.codes).where(inArray(schema.codes.code, [...madeCodes]));
});

async function sessionUser(c: Client): Promise<{ id: string; email: string; isAnonymous?: boolean; handle?: string | null } | null> {
  const res = await c.get(SESSION);
  expect(res.status).toBe(200);
  return (res.json as { user?: { id: string; email: string; isAnonymous?: boolean; handle?: string | null } } | null)?.user ?? null;
}

/** A fresh anonymous player; returns its user id. */
async function anonymousPlayer(c: Client): Promise<string> {
  const res = await c.post(ANON, {}, authHeaders);
  expect(res.status, res.text.slice(0, 200)).toBe(200);
  const id = (res.json as { user: { id: string } }).user.id;
  madeUsers.add(id);
  return id;
}

/** Ask for a sign-in code with the dev hook and return it. */
async function requestCode(c: Client, email: string, invite?: string): Promise<string> {
  const res = await c.post(REQUEST, { email, method: "code", ...(invite ? { invite } : {}) }, { "x-dev-key": DEV_KEY });
  const body = expectContract("POST /api/sign-in/request", res);
  expect(body.devCode, "the dev hook returns the code").toMatch(/^\d{6}$/);
  return body.devCode!;
}

async function idOf(email: string): Promise<string> {
  const [row] = await getDb().select({ id: schema.authUser.id }).from(schema.authUser).where(eq(schema.authUser.email, email));
  return row.id;
}

async function makeInvite(): Promise<string> {
  const code = `contract-otp-${randomBytes(4).toString("hex")}`;
  await getDb().insert(schema.codes).values({ code, kind: "invite", maxUses: 1 });
  madeCodes.add(code);
  return code;
}

describe("email codes", () => {
  it.runIf(!!DEV_KEY)("a code signs an existing player in, once", async () => {
    const existing = await user("otp-existing");
    const phone = guest();
    const code = await requestCode(phone, existing.email!);
    const ok = await phone.post(VERIFY, { email: existing.email, otp: code }, authHeaders);
    expect(ok.status, ok.text.slice(0, 200)).toBe(200);
    expect((await sessionUser(phone))?.email).toBe(existing.email);
    // Spent: the same code doesn't work again.
    const again = await guest().post(VERIFY, { email: existing.email, otp: code }, authHeaders);
    expect(again.status).toBeGreaterThanOrEqual(400);
  });

  it.runIf(!!DEV_KEY)("a wrong code is refused and signs nobody in", async () => {
    const existing = await user("otp-wrong");
    const phone = guest();
    const code = await requestCode(phone, existing.email!);
    const wrong = code === "000000" ? "111111" : "000000";
    const res = await phone.post(VERIFY, { email: existing.email, otp: wrong }, authHeaders);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(await sessionUser(phone)).toBeNull();
  });

  it("the code isn't in the answer without the dev hook", async () => {
    const existing = await user("otp-nohook");
    const res = await guest().post(REQUEST, { email: existing.email, method: "code" });
    expect(expectContract("POST /api/sign-in/request", res)).toEqual({ ok: true });
  });

  // INVITES_REQUIRED holds on the code path with the same rules as links had.
  it.runIf(process.env.INVITES_REQUIRED === "1")("a new address without an invite gets no code, by either door", async () => {
    const email = `contract-otp-new-${randomUUID().slice(0, 8)}@example.test`;
    expectError(await guest().post(REQUEST, { email }), 400);
    expectError(await guest().post(REQUEST, { email, invite: "NOT-A-CODE" }), 400);
    // Asking Better Auth directly answers 200 whatever happens, so it reveals
    // nothing; its sender refuses a new address with no stashed invite, so
    // no code is stored and none goes out (src/lib/auth.ts).
    await guest().post("/api/auth/email-otp/send-verification-otp", { email, type: "sign-in" }, authHeaders);
    const rows = await getDb()
      .select({ id: schema.authVerification.id })
      .from(schema.authVerification)
      .where(eq(schema.authVerification.identifier, `sign-in-otp-${email}`));
    expect(rows).toEqual([]);
  });

  it("magic links have retired: asking Better Auth for one is refused", async () => {
    const existing = await user("no-links");
    const res = await guest().post("/api/auth/sign-in/magic-link", { email: existing.email, callbackURL: "/" }, authHeaders);
    expect(res.status).toBe(400);
  });

  it("codes are rate-limited per address", async () => {
    const existing = await user("otp-limit");
    const statuses: number[] = [];
    // Each from its own IP, so only the per-address bucket can refuse.
    for (let i = 0; i < 7; i++) statuses.push((await guest().post(REQUEST, { email: existing.email, method: "code" })).status);
    expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(statuses.slice(5)).toEqual([429, 429]);
  });

  it("codes are rate-limited per IP", async () => {
    const c = guest();
    const statuses: number[] = [];
    for (let i = 0; i < 22; i++) {
      const res = await c.req("POST", REQUEST, {
        body: { email: `contract-otp-ip-${i}-${randomUUID().slice(0, 6)}@example.test`, method: "code" },
        cookies: false,
      });
      statuses.push(res.status);
    }
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
    expect(statuses.indexOf(429)).toBeGreaterThanOrEqual(20);
  });
});

describe("anonymous accounts, flag on", () => {
  it("first play makes a silent account: anonymous, no handle, no age stamp", async () => {
    if (!flagOn) return;
    const c = guest();
    const id = await anonymousPlayer(c);
    const me = await sessionUser(c);
    expect(me?.id).toBe(id);
    expect(me?.isAnonymous).toBe(true);
    expect(me?.handle ?? null).toBeNull();
    const [row] = await getDb()
      .select({ age: schema.authUser.ageConfirmedAt, anon: schema.authUser.isAnonymous })
      .from(schema.authUser)
      .where(eq(schema.authUser.id, id));
    expect(row).toEqual({ age: null, anon: true });
    // No second anonymous account on top of the first.
    expect((await c.post(ANON, {}, authHeaders)).status).toBe(400);
    // No handle either: that needs a real account.
    expectError(await c.req("PATCH", "/api/account/handle"), 403);
  });

  it("creating anonymous accounts is rate-limited per IP", async () => {
    if (!flagOn) return;
    const c = guest();
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await c.req("POST", ANON, { body: {}, headers: authHeaders, cookies: false });
      const id = (res.json as { user?: { id?: string } } | undefined)?.user?.id;
      if (id) madeUsers.add(id);
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);
  });

  it("adopts a madeof_anon guest: their runs move to the new account and the cookie is cleared", async () => {
    if (!flagOn) return;
    const c = guest();
    const start = await c.post("/api/combine/runs/start", { mode: "endless", theme: "everything" });
    expect(start.status).toBe(200);
    expect(start.headers.getSetCookie().some((l) => l.startsWith("madeof_anon="))).toBe(true);
    const runId = (start.json as { runId: string }).runId;

    const res = await c.post(ANON, {}, authHeaders);
    expect(res.status).toBe(200);
    const id = (res.json as { user: { id: string } }).user.id;
    madeUsers.add(id);
    expect(res.headers.getSetCookie().some((l) => /^madeof_anon=;/.test(l) || /^madeof_anon=.*max-age=0/i.test(l))).toBe(true);

    const [run] = await getDb()
      .select({ kind: schema.combineRuns.ownerKind, owner: schema.combineRuns.ownerId })
      .from(schema.combineRuns)
      .where(eq(schema.combineRuns.id, runId));
    expect(run).toEqual({ kind: "user", owner: id });
    const active = expectContract("GET /api/combine/runs/active", await c.get("/api/combine/runs/active"));
    expect(JSON.stringify(active)).toContain(runId);
  });

  it.runIf(!!DEV_KEY)("signing in to an existing account merges runs, discoveries, progress and prefs", async () => {
    if (!flagOn) return;
    const existing = await user("otp-merge");
    const targetId = await idOf(existing.email!);
    const phone = guest();
    const anonId = await anonymousPlayer(phone);

    // Play as the anonymous account: a run, a notification choice, and
    // (fixtures) discoveries in both scopes and a finished-run result.
    const start = await phone.post("/api/combine/runs/start", { mode: "endless", theme: "everything" });
    expect(start.status).toBe(200);
    const runId = (start.json as { runId: string }).runId;
    const prefs = await phone.req("PUT", "/api/account/notifications", {
      body: { kind: "daily_reminder", channel: "email", enabled: false },
    });
    expect(prefs.status).toBe(200);
    const db = getDb();
    const items = await db.select({ id: schema.items.id }).from(schema.items).limit(2);
    await db.insert(schema.combineDiscoveries).values([
      { userId: anonId, itemId: items[0].id, scope: "endless", recipeSignatures: ["a+b"] },
      { userId: anonId, itemId: items[1].id, scope: "daily" },
    ]);
    // The target already found the first one, another way.
    await db.insert(schema.combineDiscoveries).values({ userId: targetId, itemId: items[0].id, scope: "endless", recipeSignatures: ["c+d"] });
    const mark = `contract-merge-${randomUUID().slice(0, 8)}`;
    await db.insert(schema.progress).values({ id: randomUUID(), userId: anonId, kind: "combine", ref: "everything", result: { mark, score: 1 } });

    const code = await requestCode(phone, existing.email!);
    const res = await phone.post(VERIFY, { email: existing.email, otp: code }, authHeaders);
    expect(res.status, res.text.slice(0, 200)).toBe(200);
    expect((await sessionUser(phone))?.id).toBe(targetId);

    // The anonymous account is gone; everything it had is the target's.
    expect(await db.select().from(schema.authUser).where(eq(schema.authUser.id, anonId))).toEqual([]);
    const [run] = await db.select({ owner: schema.combineRuns.ownerId }).from(schema.combineRuns).where(eq(schema.combineRuns.id, runId));
    expect(run.owner).toBe(targetId);
    const found = await db
      .select({ item: schema.combineDiscoveries.itemId, scope: schema.combineDiscoveries.scope, sigs: schema.combineDiscoveries.recipeSignatures })
      .from(schema.combineDiscoveries)
      .where(eq(schema.combineDiscoveries.userId, targetId));
    expect(found.find((d) => d.item === items[0].id && d.scope === "endless")?.sigs).toEqual(["a+b", "c+d"]);
    expect(found.some((d) => d.item === items[1].id && d.scope === "daily")).toBe(true);
    const [result] = await db
      .select({ userId: schema.progress.userId })
      .from(schema.progress)
      .where(sql`${schema.progress.result}->>'mark' = ${mark}`);
    expect(result.userId).toBe(targetId);
    const [pref] = await db
      .select({ enabled: schema.notificationPrefs.enabled })
      .from(schema.notificationPrefs)
      .where(eq(schema.notificationPrefs.userId, targetId));
    expect(pref?.enabled).toBe(false);
  });

  it.runIf(!!DEV_KEY && process.env.INVITES_REQUIRED === "1")(
    "signing up from an anonymous account keeps its runs and gets a real account",
    async () => {
      if (!flagOn) return;
      const phone = guest();
      const anonId = await anonymousPlayer(phone);
      const start = await phone.post("/api/combine/runs/start", { mode: "endless", theme: "everything" });
      const runId = (start.json as { runId: string }).runId;
      const email = `contract-otp-signup-${randomBytes(4).toString("hex")}@example.test`;
      const code = await requestCode(phone, email, await makeInvite());
      const res = await phone.post(VERIFY, { email, otp: code }, authHeaders);
      expect(res.status, res.text.slice(0, 200)).toBe(200);
      const me = await sessionUser(phone);
      expect(me?.email).toBe(email);
      expect(me?.isAnonymous ?? false).toBe(false);
      expect(me?.handle).toBeTruthy();
      madeUsers.add(me!.id);
      const [run] = await getDb().select({ owner: schema.combineRuns.ownerId }).from(schema.combineRuns).where(eq(schema.combineRuns.id, runId));
      expect(run.owner).toBe(me!.id);
      expect(await getDb().select().from(schema.authUser).where(eq(schema.authUser.id, anonId))).toEqual([]);
    },
  );

  it("anonymous players never appear on public leaderboards", async () => {
    if (!flagOn) return;
    const c = guest();
    const id = await anonymousPlayer(c);
    const handle = `anon-board-${randomBytes(3).toString("hex")}`;
    const db = getDb();
    await db.update(schema.authUser).set({ handle }).where(eq(schema.authUser.id, id));
    const day = "2001-01-01";
    await db.insert(schema.progress).values([
      { id: randomUUID(), userId: id, kind: "combine", ref: "everything", result: { daily: day, manifestFound: 99, manifestSize: 99, turns: 1, score: 1 } },
      { id: `link:${id}:${day}`, userId: id, kind: "link", ref: day, result: { day, moves: 1, par: 1, hints: 0, gaveUp: false, ranked: true } },
    ]);
    const combine = await guest().get("/api/combine/daily/leaderboard", { day, theme: "everything" });
    expect(combine.text).not.toContain(handle);
    const link = await guest().get("/api/link/daily/leaderboard", { day });
    expect(link.text).not.toContain(handle);
  });

  // 5a: anonymous players play and see their rank privately, against the
  // public board (themselves added), never on it.
  it.runIf(!!DEV_KEY)("an anonymous player's Link rank counts the public board plus themselves", async () => {
    if (!flagOn) return;
    const db = getDb();
    // A day nobody else plays: a random one in 1950–1999.
    const r = randomBytes(3);
    const day = `${1950 + (r[0] % 50)}-${String(1 + (r[1] % 12)).padStart(2, "0")}-${String(1 + (r[2] % 28)).padStart(2, "0")}`;
    const solve = (userId: string, moves: number) => ({
      id: `link:${userId}:${day}`,
      userId,
      kind: "link",
      ref: day,
      result: { day, moves, par: 1, hints: 0, gaveUp: false, ranked: true, durationMs: 1000 },
    });
    const pub = await user("rank-public");
    const [pubRow] = await db.select({ id: schema.authUser.id }).from(schema.authUser).where(eq(schema.authUser.email, pub.email!));
    const other = guest();
    const otherAnon = await anonymousPlayer(other);
    const c = guest();
    const anon = await anonymousPlayer(c);
    await db.insert(schema.progress).values([solve(pubRow.id, 1), solve(otherAnon, 2), solve(anon, 3)]);

    const rank = await c.get("/api/link/daily/rank", { day });
    // The public player ahead, the other anonymous player not counted at all.
    expect(expectContract("GET /api/link/daily/rank", rank)).toEqual({ rank: { position: 2, total: 2 } });
    // The public player's own rank doesn't count either anonymous player.
    const pubRank = await pub.get("/api/link/daily/rank", { day });
    expect(expectContract("GET /api/link/daily/rank", pubRank)).toEqual({ rank: { position: 1, total: 1 } });
    await db.delete(schema.progress).where(eq(schema.progress.ref, day));
  });
});

describe("anonymous accounts, flag off", () => {
  it("there is no anonymous sign-in and guests keep the madeof_anon cookie", async () => {
    if (flagOn) return;
    expect((await guest().post(ANON, {}, authHeaders)).status).toBe(404);
    const start = await guest().post("/api/combine/runs/start", { mode: "endless", theme: "everything" });
    expect(start.headers.getSetCookie().some((l) => l.startsWith("madeof_anon="))).toBe(true);
  });
});

describe("GET /api/dev/users (one-tap dev sign-in)", () => {
  it("is a 404 without the dev-login key, or with a wrong one", async () => {
    expectError(await guest().get("/api/dev/users"), 404);
    expectError(await guest().get("/api/dev/users", undefined, { authorization: "Bearer not-the-key" }), 404);
  });

  it.runIf(!!DEV_KEY)("lists the dev accounts with the key: a plain player at least", async () => {
    const res = await guest().get("/api/dev/users", undefined, { authorization: `Bearer ${DEV_KEY}` });
    expect(res.status).toBe(200);
    const users = (res.json as { users: { email: string; label: string; role: string }[] }).users;
    expect(users.some((u) => u.role === "user")).toBe(true);
    for (const u of users) {
      expect(u.email).toMatch(/@/);
      expect(["admin", "user"]).toContain(u.role);
      expect(u.label).toBeTruthy();
    }
  });
});
