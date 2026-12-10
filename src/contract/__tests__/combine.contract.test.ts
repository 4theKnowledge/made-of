import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import { getDb, schema } from "@/db/client";
import { combineRoutes } from "@made-of/contract/combine";
import { cleanup, expectContract, expectError, expectRateLimit, guest, user, type Client, type Res } from "./harness";

/*
 * Local helpers (this file only):
 * - `expectContract` checks against `combineRoutes` directly, so the file
 *   runs and types on its own whether or not routes.ts spreads them yet.
 * - `idOf` / `touched`: DB fixtures. `progress.user_id` has no FK, so
 *   deleting an account leaves its progress rows behind; afterAll removes
 *   every progress row this file's users made before `cleanup()`.
 */


const touched = new Set<string>();

/** The signed-in client's user id and handle. */
async function idOf(c: Client): Promise<{ id: string; handle: string | null }> {
  const [row] = await getDb()
    .select({ id: schema.authUser.id, handle: schema.authUser.handle })
    .from(schema.authUser)
    .where(eq(schema.authUser.email, c.email!));
  touched.add(row.id);
  return row;
}

function dayOffset(n: number): string {
  return new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
}

/** Today in UTC: always open somewhere. */
const today = dayOffset(0);
let liveIds: string[] = [];
/** Today's daily core + bonus item ids and names (server-only). */
let dailySecrets: string[] = [];

beforeAll(async () => {
  const items = await getDb()
    .select({ id: schema.items.id })
    .from(schema.items)
    .where(eq(schema.items.status, "live"))
    .limit(5);
  liveIds = items.map((r) => r.id);

  const [daily] = await getDb()
    .select({ payload: schema.combineDailies.payload })
    .from(schema.combineDailies)
    .where(and(eq(schema.combineDailies.themeCode, "everything"), eq(schema.combineDailies.day, today)));
  const p = (daily?.payload ?? {}) as { manifest?: string[]; bonus?: string[] };
  const ids = [...(p.manifest ?? []), ...(p.bonus ?? [])];
  if (ids.length) {
    const named = await getDb()
      .select({ name: schema.items.name, slug: schema.items.slug })
      .from(schema.items)
      .where(inArray(schema.items.id, ids));
    // Names as JSON string values, so "salt" doesn't match inside "basalt".
    dailySecrets = [...ids, ...named.flatMap((n) => [`"${n.name}"`, `"${n.slug}"`])];
  }
});

afterAll(async () => {
  if (touched.size) await getDb().delete(schema.progress).where(inArray(schema.progress.userId, [...touched]));
  await cleanup();
});

/** Nothing of today's daily list in a response body. */
function expectNoDailySecrets(res: Res) {
  for (const s of dailySecrets) expect(res.text, "daily item leaked").not.toContain(s);
}

describe("Combine themes", () => {
  it("lists published, non-empty themes for anyone", async () => {
    const body = expectContract("GET /api/combine/themes", await guest().get("/api/combine/themes"));
    expect(body.themes.map((t) => t.code)).toContain("everything");
  });

  it("hides unpublished themes", async () => {
    const drafts = await getDb()
      .select({ code: schema.combineThemes.code })
      .from(schema.combineThemes)
      .where(eq(schema.combineThemes.isPublished, false));
    const body = expectContract("GET /api/combine/themes", await guest().get("/api/combine/themes"));
    const listed = new Set(body.themes.map((t) => t.code));
    for (const d of drafts) expect(listed.has(d.code), d.code).toBe(false);
  });
});

describe("Combine collection", () => {
  it("needs sign-in", async () => {
    expectError(await guest().get("/api/combine/collection"), 401);
    expectError(await guest().get("/api/combine/collection", { scope: "daily" }), 401);
  });

  it("keeps endless and daily apart; unknown scope reads endless; only the caller's rows", async () => {
    const a = await user("cb-coll-a");
    const b = await user("cb-coll-b");
    const { id } = await idOf(a);
    const [x, y] = liveIds;
    await getDb()
      .insert(schema.combineDiscoveries)
      .values([
        { userId: id, itemId: x, scope: "endless", recipeSignatures: ["p+q"] },
        { userId: id, itemId: y, scope: "daily" },
      ]);

    const endless = expectContract("GET /api/combine/collection", await a.get("/api/combine/collection"));
    expect(Object.keys(endless.found)).toEqual([x]);
    expect(endless.signatures).toEqual({ [x]: ["p+q"] });

    const named = expectContract("GET /api/combine/collection", await a.get("/api/combine/collection", { scope: "endless" }));
    expect(named).toEqual(endless);

    const daily = expectContract("GET /api/combine/collection", await a.get("/api/combine/collection", { scope: "daily" }));
    expect(Object.keys(daily.found)).toEqual([y]);
    expect(daily.signatures).toEqual({});

    // Unknown scopes fall back to endless rather than 400.
    const odd = expectContract("GET /api/combine/collection", await a.get("/api/combine/collection", { scope: "DAILY" }));
    expect(odd).toEqual(endless);

    const other = expectContract("GET /api/combine/collection", await b.get("/api/combine/collection", { scope: "daily" }));
    expect(other).toEqual({ found: {}, signatures: {} });
  });

  it("the retired writer is 410 Gone for everyone and writes nothing", async () => {
    const c = await user("cb-coll-post");
    expectError(await guest().post("/api/combine/collection", { itemId: liveIds[0] }), 410);
    expectError(await c.post("/api/combine/collection", { found: { [liveIds[0]]: Date.now() } }), 410);
    const after = expectContract("GET /api/combine/collection", await c.get("/api/combine/collection"));
    expect(after.found).toEqual({});
  });
});

describe("Combine daily status", () => {
  /** The daily's host theme, as the server reads it (T-0557). */
  let hostTheme = "everything";
  beforeAll(async () => {
    const [row] = await getDb()
      .select({ themeCode: schema.combineDailyConfig.themeCode })
      .from(schema.combineDailyConfig)
      .where(eq(schema.combineDailyConfig.id, "current"));
    hostTheme = row?.themeCode ?? "everything";
  });

  it("guest: null; bad, closed and future days 400", async () => {
    const res = await guest().get("/api/combine/daily/status", { day: today });
    expect(expectContract("GET /api/combine/daily/status", res)).toEqual({ finished: null, theme: hostTheme, record: null });
    expectError(await guest().get("/api/combine/daily/status", { day: "nope" }), 400);
    expectError(await guest().get("/api/combine/daily/status"), 400);
    expectError(await guest().get("/api/combine/daily/status", { day: dayOffset(-5) }), 400);
    expectError(await guest().get("/api/combine/daily/status", { day: dayOffset(5) }), 400);
  });

  it("signed in: finished only once the caller has a result for that day", async () => {
    const a = await user("cb-status-a");
    const b = await user("cb-status-b");
    const { id } = await idOf(a);
    await idOf(b);
    const before = await a.get("/api/combine/daily/status", { day: today });
    const empty = { streak: { current: 0, best: 0 }, today: null, yesterday: null };
    expect(expectContract("GET /api/combine/daily/status", before)).toEqual({ finished: false, theme: hostTheme, record: empty });

    await getDb()
      .insert(schema.progress)
      .values([
        { id: randomUUID(), userId: id, kind: "combine", ref: "everything", result: { daily: today, turns: 30 } },
        // Yesterday, core complete: the intro's streak and yesterday line (T-0582).
        {
          id: randomUUID(),
          userId: id,
          kind: "combine",
          ref: "everything",
          result: { daily: dayOffset(-1), turns: 21, manifestFound: 8, manifestSize: 8, bonusFound: 1, bonusSize: 3, score: 50, made: 14, durationMs: 60_000 },
        },
      ]);

    const after = await a.get("/api/combine/daily/status", { day: today });
    expect(expectContract("GET /api/combine/daily/status", after)).toEqual({
      finished: true,
      theme: hostTheme,
      record: {
        streak: { current: 1, best: 1 },
        today: { turns: 30, coreFound: 0, coreSize: 0, bonusFound: 0, bonusSize: 0, score: 0, made: 0, durationMs: null },
        yesterday: { turns: 21, coreFound: 8, coreSize: 8, bonusFound: 1, bonusSize: 3, score: 50, made: 14, durationMs: 60_000 },
      },
    });
    expectNoDailySecrets(after);

    // Someone else's finish is not yours.
    const other = await b.get("/api/combine/daily/status", { day: today });
    expect(expectContract("GET /api/combine/daily/status", other)).toEqual({ finished: false, theme: hostTheme, record: empty });
  });

  it("rate limit: refuses past 30 a minute from one visitor (search limiter)", async () => {
    const c = guest();
    await expectRateLimit(() => c.get("/api/combine/daily/status", { day: today }), 30);
  });
});

describe("Combine daily leaderboard", () => {
  it("bad day or theme 400", async () => {
    expectError(await guest().get("/api/combine/daily/leaderboard"), 400);
    expectError(await guest().get("/api/combine/daily/leaderboard", { day: "2026-1-1" }), 400);
    expectError(await guest().get("/api/combine/daily/leaderboard", { day: today, theme: "everyday" }), 400);
  });

  it("handles only, one row per player at their best, ranked by core found then turns", async () => {
    const a = await user("cb-board-a");
    const b = await user("cb-board-b");
    const ua = await idOf(a);
    const ub = await idOf(b);
    for (const u of [ua, ub]) {
      if (!u.handle) {
        u.handle = `contract-${randomUUID().slice(0, 8)}`;
        await getDb().update(schema.authUser).set({ handle: u.handle }).where(eq(schema.authUser.id, u.id));
      }
    }
    const row = (userId: string, r: Record<string, number>) => ({
      id: randomUUID(),
      userId,
      kind: "combine",
      ref: "everything",
      result: { daily: today, manifestSize: 5, bonusSize: 3, durationMs: 90_000, score: 100, ...r },
    });
    await getDb()
      .insert(schema.progress)
      .values([
        // A: a worse and a better attempt; only the better one shows.
        row(ua.id, { manifestFound: 4, bonusFound: 0, turns: 20 }),
        row(ua.id, { manifestFound: 5, bonusFound: 1, turns: 41 }),
        // B: same core, fewer turns, so above A.
        row(ub.id, { manifestFound: 5, bonusFound: 0, turns: 33 }),
      ]);

    const res = await guest().get("/api/combine/daily/leaderboard", { day: today });
    const body = expectContract("GET /api/combine/daily/leaderboard", res);
    expect(body).toMatchObject({ day: today, theme: "everything" });

    const mine = body.rows.filter((r) => r.handle === ua.handle);
    expect(mine).toEqual([
      {
        handle: ua.handle,
        manifestFound: 5,
        manifestSize: 5,
        bonusFound: 1,
        bonusSize: 3,
        turns: 41,
        durationMs: 90_000,
        score: 100,
      },
    ]);
    const ia = body.rows.findIndex((r) => r.handle === ua.handle);
    const ib = body.rows.findIndex((r) => r.handle === ub.handle);
    expect(ib).toBeGreaterThanOrEqual(0);
    expect(ib).toBeLessThan(ia);

    // No user ids, emails or the day's items anywhere in the body.
    for (const leak of [ua.id, ub.id, a.email!, b.email!, "@"]) expect(res.text).not.toContain(leak);
    expectNoDailySecrets(res);
  });
});

describe("Combine reactions", () => {
  it("GET works signed out with mine null; empty query gives empty maps", async () => {
    expect(expectContract("GET /api/combine/reactions", await guest().get("/api/combine/reactions"))).toEqual({
      recipe: {},
      item: {},
    });
    const id = randomUUID();
    const body = expectContract("GET /api/combine/reactions", await guest().get("/api/combine/reactions", { item: id }));
    expect(body).toEqual({ recipe: {}, item: { [id]: { mine: null, up: 0, down: 0 } } });
  });

  it("POST needs sign-in; bad input 400", async () => {
    const t = randomUUID();
    expectError(await guest().post("/api/combine/reactions", { targetKind: "item", targetId: t, value: 1 }), 401);
    const c = await user("cb-react-bad");
    expectError(await c.post("/api/combine/reactions", "{nope"), 400);
    expectError(await c.post("/api/combine/reactions", { targetKind: "link", targetId: t, value: 1 }), 400);
    expectError(await c.post("/api/combine/reactions", { targetKind: "item", value: 1 }), 400);
    expectError(await c.post("/api/combine/reactions", { targetKind: "item", targetId: t, value: 2 }), 400);
    expectError(await c.post("/api/combine/reactions", { targetKind: "item", targetId: t, value: "1" }), 400);
  });

  it("a vote only sets the caller's own reaction; counts are shared", async () => {
    const a = await user("cb-react-a");
    const b = await user("cb-react-b");
    const recipe = randomUUID();
    const read = async (c: Client) =>
      expectContract("GET /api/combine/reactions", await c.get("/api/combine/reactions", { recipe })).recipe[recipe];

    const up = await a.post("/api/combine/reactions", { targetKind: "recipe", targetId: recipe, value: 1, reason: "neat" });
    expect(expectContract("POST /api/combine/reactions", up)).toEqual({ ok: true, value: 1 });
    expect(await read(a)).toEqual({ mine: 1, up: 1, down: 0 });
    expect(await read(b)).toEqual({ mine: null, up: 1, down: 0 });
    expect(await read(guest())).toEqual({ mine: null, up: 1, down: 0 });

    expectContract("POST /api/combine/reactions", await b.post("/api/combine/reactions", { targetKind: "recipe", targetId: recipe, value: -1 }));
    expect(await read(b)).toEqual({ mine: -1, up: 1, down: 1 });
    expect((await read(a)).mine).toBe(1);

    // A flips, then clears; B's vote stands throughout.
    expectContract("POST /api/combine/reactions", await a.post("/api/combine/reactions", { targetKind: "recipe", targetId: recipe, value: -1 }));
    expect(await read(a)).toEqual({ mine: -1, up: 0, down: 2 });
    const clear = await a.post("/api/combine/reactions", { targetKind: "recipe", targetId: recipe, value: 0 });
    expect(expectContract("POST /api/combine/reactions", clear)).toEqual({ ok: true, value: 0 });
    expect(await read(a)).toEqual({ mine: null, up: 0, down: 1 });
    expect(await read(b)).toEqual({ mine: -1, up: 0, down: 1 });

    // The reason is stored but never served back.
    const res = await guest().get("/api/combine/reactions", { recipe });
    expect(res.text).not.toContain("neat");

    // Clean up B's vote (A's is already gone).
    await b.post("/api/combine/reactions", { targetKind: "recipe", targetId: recipe, value: 0 });
  });

  // T-0512: reactions.target_id is a uuid column and the routes pass ids
  // straight to Postgres, so a malformed id is a 500 (cast error), not a 400.
  // GET src/app/api/combine/reactions/route.ts:35-40 (parseIds) and POST :127.
  it.fails("T-0512: GET with a malformed id is a 400, not a 500", async () => {
    expectError(await guest().get("/api/combine/reactions", { item: "not-a-uuid" }), 400);
  });

  it.fails("T-0512: POST with a malformed targetId is a 400, not a 500", async () => {
    const c = await user("cb-react-uuid");
    expectError(await c.post("/api/combine/reactions", { targetKind: "item", targetId: "not-a-uuid", value: 1 }), 400);
  });
});

describe("Combine tutorial seen", () => {
  it("needs sign-in", async () => {
    expectError(await guest().post("/api/combine/tutorial-seen"), 401);
  });

  it("flags the caller only", async () => {
    const a = await user("cb-tut-a");
    const b = await user("cb-tut-b");
    const ua = await idOf(a);
    const ub = await idOf(b);
    const seen = async (id: string) =>
      (
        await getDb()
          .select({ v: schema.authUser.hasSeenCombineTutorial })
          .from(schema.authUser)
          .where(eq(schema.authUser.id, id))
      )[0].v;
    expect(await seen(ua.id)).toBe(false);
    expect(expectContract("POST /api/combine/tutorial-seen", await a.post("/api/combine/tutorial-seen"))).toEqual({ ok: true });
    // Idempotent.
    expectContract("POST /api/combine/tutorial-seen", await a.post("/api/combine/tutorial-seen"));
    expect(await seen(ua.id)).toBe(true);
    expect(await seen(ub.id)).toBe(false);
  });
});

describe("Combine theme completion", () => {
  let version: number;

  beforeAll(async () => {
    const [t] = await getDb()
      .select({ v: schema.combineThemes.collectionVersion })
      .from(schema.combineThemes)
      .where(eq(schema.combineThemes.code, "everything"));
    version = t.v;
  });

  /** Give a user every live item as a discovery in one scope. */
  async function discoverAll(userId: string, scope: "endless" | "daily") {
    await getDb().execute(sql`
      INSERT INTO combine_discoveries (user_id, item_id, scope)
      SELECT ${userId}, id, ${scope}::combine_scope FROM items WHERE status = 'live'
      ON CONFLICT DO NOTHING
    `);
  }

  it("needs sign-in", async () => {
    expectError(await guest().get("/api/me/combine/theme-completion"), 401);
    expectError(await guest().post("/api/me/combine/theme-completion", { themeCode: "everything", version: 0 }), 401);
  });

  it("bad input 400, unknown theme 404, stale version 409, incomplete 403", async () => {
    const c = await user("cb-comp-bad");
    await idOf(c);
    const p = (body: unknown) => c.post("/api/me/combine/theme-completion", body);
    expectError(await p("{nope"), 400);
    expectError(await p({ version }), 400);
    expectError(await p({ themeCode: "", version }), 400);
    expectError(await p({ themeCode: "everything" }), 400);
    expectError(await p({ themeCode: "everything", version: -1 }), 400);
    expectError(await p({ themeCode: "everything", version: 1.5 }), 400);
    expectError(await p({ themeCode: "everything", version: String(version) }), 400);
    expectError(await p({ themeCode: `contract-none-${randomUUID().slice(0, 6)}`, version: 0 }), 404);

    const stale = await p({ themeCode: "everything", version: version + 1000 });
    expectError(stale, 409);
    expect(stale.json).toMatchObject({ error: "version_mismatch", currentVersion: version });

    const short = await p({ themeCode: "everything", version });
    expectError(short, 403);
    expect(short.json).toMatchObject({ error: "not_complete" });
    expect((short.json as { missing: string[] }).missing.length).toBeGreaterThan(0);

    expect(expectContract("GET /api/me/combine/theme-completion", await c.get("/api/me/combine/theme-completion"))).toEqual({
      completions: [],
    });
  });

  it("daily discoveries don't count toward an endless theme", async () => {
    const c = await user("cb-comp-daily");
    await discoverAll((await idOf(c)).id, "daily");
    expectError(await c.post("/api/me/combine/theme-completion", { themeCode: "everything", version }), 403);
  });

  it("records once for the caller only, then reports alreadyRecorded", async () => {
    const a = await user("cb-comp-a");
    const b = await user("cb-comp-b");
    await discoverAll((await idOf(a)).id, "endless");
    await idOf(b);

    const first = expectContract(
      "POST /api/me/combine/theme-completion",
      await a.post("/api/me/combine/theme-completion", { themeCode: "everything", version }),
    );
    expect(first).toMatchObject({ ok: true, alreadyRecorded: false, completedVersion: version });
    expect(first.itemCount).toBeGreaterThan(0);

    const again = expectContract(
      "POST /api/me/combine/theme-completion",
      await a.post("/api/me/combine/theme-completion", { themeCode: "everything", version }),
    );
    expect(again).toEqual({ ...first, alreadyRecorded: true });

    const list = expectContract("GET /api/me/combine/theme-completion", await a.get("/api/me/combine/theme-completion"));
    expect(list.completions).toEqual([
      { themeCode: "everything", completedVersion: version, completedAt: first.completedAt, itemCount: first.itemCount },
    ]);

    const other = expectContract("GET /api/me/combine/theme-completion", await b.get("/api/me/combine/theme-completion"));
    expect(other.completions).toEqual([]);
  });

  // T-0513: the POST looks the theme up without `is_published`, so a signed-in
  // player can probe a draft theme: a 409 tells its version, a 403 lists every
  // member's item id (`missing`), and an empty or unbuilt draft records a
  // completion. Drafts are admin-only ("lets curators iterate without leaking
  // work-in-progress themes"); the route should 404 them like /api/combine/themes
  // hides them. src/app/api/me/combine/theme-completion/route.ts:83-91.
  it.fails("T-0513: an unpublished theme is a 404, not probeable or completable", async () => {
    const code = `contract-draft-${randomUUID().slice(0, 8)}`;
    await getDb().insert(schema.combineThemes).values({ code, label: "Contract draft", isPublished: false });
    try {
      const c = await user("cb-comp-draft");
      await idOf(c);
      const res = await c.post("/api/me/combine/theme-completion", { themeCode: code, version: 0 });
      expectError(res, 404);
    } finally {
      await getDb().delete(schema.progress).where(eq(schema.progress.ref, code));
      await getDb().delete(schema.combineThemes).where(eq(schema.combineThemes.code, code));
    }
  });
});
