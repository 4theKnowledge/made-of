import { randomUUID } from "node:crypto";
import { eq, inArray, like, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import { getDb, schema } from "@/db/client";
import { ENGINE_REVISION, ENGINE_VERSION } from "@/combine/engine";
import { MIN_APP_VERSION } from "@/lib/app-version";
import { miscRoutes } from "@made-of/contract/misc";
import { cleanup, expectContract, expectError, expectRateLimit, guest, user, type Client, type Res } from "./harness";
import { insertDraftItem, makeAdmin } from "./db";

async function userId(c: Client): Promise<string> {
  const [row] = await getDb()
    .select({ id: schema.authUser.id })
    .from(schema.authUser)
    .where(eq(schema.authUser.email, c.email!));
  return row.id;
}

/** Any email-looking string in a body. */
const EMAIL = /[^\s"@]+@[^\s"@]+\.[a-z]{2,}/i;

const RUN = randomUUID().slice(0, 8);
/** Feedback rows these tests create carry this URL prefix, for cleanup. */
const FEEDBACK_MARK = `contract-misc://${RUN}`;
const bannerIds: string[] = [];
/** Emails a sign-in code was requested for, to clear their verification rows. */
const signInEmails: string[] = [];

afterAll(async () => {
  const db = getDb();
  if (bannerIds.length) await db.delete(schema.siteBanners).where(inArray(schema.siteBanners.id, bannerIds));
  await db.delete(schema.feedback).where(like(schema.feedback.url, `${FEEDBACK_MARK}%`));
  for (const email of signInEmails) {
    await db.delete(schema.authVerification).where(eq(schema.authVerification.identifier, `sign-in-otp-${email.toLowerCase()}`));
  }
  await cleanup();
});

describe("health and version", () => {
  it("health is ok", async () => {
    expectContract("GET /api/health", await guest().get("/api/health"));
  });

  it("version names the build and the app's version gate (T-0578)", async () => {
    const body = expectContract("GET /api/version", await guest().get("/api/version"));
    expect(body.engineVersion).toBe(ENGINE_VERSION);
    expect(body.engineRevision).toBe(ENGINE_REVISION);
    expect(body.minAppVersion).toBe(MIN_APP_VERSION);
  });
});

describe("banners", () => {
  let liveBefore = 0;
  beforeAll(async () => {
    const res = await getDb().execute(sql`SELECT count(*)::int AS n FROM site_banners WHERE status = 'live'`);
    const rows = (res as unknown as { rows?: unknown[] }).rows ?? (res as unknown as unknown[]);
    liveBefore = Number((rows as Array<{ n: number }>)[0].n);
  });

  async function insertBanner(values: Partial<typeof schema.siteBanners.$inferInsert>): Promise<string> {
    const [row] = await getDb()
      .insert(schema.siteBanners)
      .values({ body: `Contract banner ${RUN}`, ...values })
      .returning({ id: schema.siteBanners.id });
    bannerIds.push(row.id);
    return row.id;
  }

  const setBanner = (id: string, values: Partial<typeof schema.siteBanners.$inferInsert>) =>
    getDb().update(schema.siteBanners).set(values).where(eq(schema.siteBanners.id, id));

  const activeFor = async (c: Client) => expectContract("GET /api/banners/active", await c.get("/api/banners/active")).banner;

  it("answers null or one display-only banner", async () => {
    const res = await guest().get("/api/banners/active");
    expectContract("GET /api/banners/active", res);
    expect(res.text).not.toMatch(EMAIL);
  });

  it("shows only the live banner, in its window, to its audience", async (ctx) => {
    // The DB allows one live banner; leave a real one alone.
    if (liveBefore > 0) ctx.skip();
    const g = guest();
    const u = await user("banner");
    const admin = await user("banner-admin");
    await makeAdmin(admin);

    const draft = await insertBanner({ status: "draft" });
    const id = await insertBanner({
      status: "live",
      severity: "warn",
      dismissible: false,
      endsAt: new Date(Date.now() - 60_000),
    });
    try {
      // A draft never shows; an expired live banner doesn't either.
      expect(await activeFor(g)).toBeNull();

      await setBanner(id, { endsAt: new Date(Date.now() + 3_600_000), startsAt: new Date(Date.now() + 60_000) });
      expect(await activeFor(g), "not started yet").toBeNull();

      await setBanner(id, { startsAt: new Date(Date.now() - 60_000) });
      expect(await activeFor(g)).toEqual({ id, body: `Contract banner ${RUN}`, severity: "warn", dismissible: false });
      expect(await activeFor(u)).toMatchObject({ id });

      await setBanner(id, { audience: "signed_in" });
      expect(await activeFor(g)).toBeNull();
      expect(await activeFor(u)).toMatchObject({ id });

      await setBanner(id, { audience: "signed_out" });
      expect(await activeFor(g)).toMatchObject({ id });
      expect(await activeFor(u)).toBeNull();

      await setBanner(id, { audience: "admins_only" });
      expect(await activeFor(g)).toBeNull();
      expect(await activeFor(u)).toBeNull();
      expect(await activeFor(admin)).toMatchObject({ id });

      await setBanner(id, { audience: "everyone", status: "archived" });
      expect(await activeFor(g)).toBeNull();

    } finally {
      await getDb().delete(schema.siteBanners).where(inArray(schema.siteBanners.id, [id, draft]));
    }
  });
});

describe("feedback", () => {
  const fb = (c: Client, body: unknown) => c.post("/api/feedback", body);
  const stored = async (id: string) => {
    const [row] = await getDb().select().from(schema.feedback).where(eq(schema.feedback.id, id));
    return row;
  };

  it("guests can send a note; it's stored unattributed and trimmed to known fields", async () => {
    const body = expectContract(
      "POST /api/feedback",
      await fb(guest(), {
        type: "other",
        payload: { note: "  contract note  ", email: "someone@example.test" },
        url: `${FEEDBACK_MARK}/other`,
      }),
      201,
    );
    const row = await stored(body.id);
    expect(row.userId).toBeNull();
    expect(row.payload).toEqual({ note: "contract note" });
  });

  it("each type with its minimum payload", async () => {
    const c = await user("feedback");
    const uid = await userId(c);
    const cases = [
      { type: "suggest_item", payload: { name: "Contract widget" } },
      { type: "suggest_recipe", payload: { inputs: ["water", "flour"], output: "dough" } },
      { type: "report", payload: { itemId: "contract-item", category: "wrong" } },
      { type: "other", payload: { note: "hi" } },
    ];
    for (const body of cases) {
      const res = expectContract("POST /api/feedback", await fb(c, { ...body, url: `${FEEDBACK_MARK}/${body.type}` }), 201);
      expect((await stored(res.id)).userId).toBe(uid);
    }
  });

  it("recipe suggestions need sign-in", async () => {
    expectError(
      await fb(guest(), { type: "suggest_recipe", payload: { inputs: ["water"] }, url: `${FEEDBACK_MARK}/x` }),
      401,
    );
  });

  it("refuses unknown types, empty payloads and bad JSON", async () => {
    const c = guest();
    expectError(await fb(c, "{not json"), 400);
    expectError(await fb(c, { type: "praise", payload: { note: "x" } }), 400);
    expectError(await fb(c, { payload: { note: "x" } }), 400);
    expectError(await fb(c, { type: "other", payload: { note: "   " } }), 400);
    expectError(await fb(c, { type: "suggest_item", payload: { context: "no name" } }), 400);
    expectError(await fb(c, { type: "report", payload: { category: "only a category" } }), 400);
    const signedIn = await user("feedback-bad");
    expectError(await fb(signedIn, { type: "suggest_recipe", payload: { inputs: "water" } }), 400);
    expectError(await fb(signedIn, { type: "suggest_recipe", payload: { inputs: [" ", 3] } }), 400);
  });

  it("rate limit: refuses past 10 an hour from one visitor", async () => {
    const c = guest();
    // Invalid bodies still spend a token, and store nothing.
    await expectRateLimit(() => fb(c, { type: "nope" }), 10);
  });
});

describe("unsubscribe", () => {
  const unsub = (c: Client, query: Record<string, string>) =>
    c.req("POST", "/api/notifications/unsubscribe", { query, body: "List-Unsubscribe=One-Click" });

  it("refuses missing, unknown and badly signed links, and changes nothing", async () => {
    const c = await user("unsub");
    const u = await userId(c);
    const g = guest();
    expectError(await unsub(g, {}), 400);
    expectError(await unsub(g, { u, k: "weekly_digest", c: "email", s: "x" }), 400);
    expectError(await unsub(g, { u, k: "daily_reminder", c: "push", s: "x" }), 400);
    expectError(await unsub(g, { u, k: "daily_reminder", c: "email", s: "" }), 400);
    expectError(await unsub(g, { u, k: "daily_reminder", c: "email", s: "A".repeat(43) }), 400);

    const prefs = await c.get("/api/account/notifications");
    expect((prefs.json as { prefs: Array<{ isDefault: boolean }> }).prefs[0].isDefault).toBe(true);
  });

  it("has no GET, so link scanners can't unsubscribe anyone", async () => {
    const res = await guest().get("/api/notifications/unsubscribe", { u: "x", k: "daily_reminder", c: "email", s: "x" });
    expect(res.status).toBe(405);
  });
});

describe("pictograms", () => {
  async function anyKindWithPictogram(): Promise<string | null> {
    const res = await getDb().execute(sql`SELECT code FROM kinds WHERE pictogram IS NOT NULL LIMIT 1`);
    const rows = (res as unknown as { rows?: unknown[] }).rows ?? (res as unknown as unknown[]);
    return (rows as Array<{ code: string }>)[0]?.code ?? null;
  }

  function expectCacheable(res: Res) {
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    expect(res.headers.get("cache-control")).toMatch(/public/);
    expect(res.headers.get("etag")).toBeTruthy();
  }

  it("kind: its SVG markup, cacheable; unknown kind is null", async () => {
    const code = await anyKindWithPictogram();
    if (code) {
      const res = await guest().get(`/api/pictograms/kind/${encodeURIComponent(code)}`);
      expect(expectContract("GET /api/pictograms/kind/[code]", res).svg).toBeTruthy();
      expectCacheable(res);
    }
    const none = await guest().get("/api/pictograms/kind/contract-no-such-kind");
    expect(expectContract("GET /api/pictograms/kind/[code]", none).svg).toBeNull();
  });

  it("item: answers for a live item by name, cacheable; unknown name is null", async () => {
    const res0 = await getDb().execute(sql`SELECT name FROM items WHERE status = 'live' AND name LIKE '% %' LIMIT 1`);
    const rows = (res0 as unknown as { rows?: unknown[] }).rows ?? (res0 as unknown as unknown[]);
    const name = (rows as Array<{ name: string }>)[0]?.name ?? "water";
    const res = await guest().get(`/api/pictograms/item/${encodeURIComponent(name)}`);
    expectContract("GET /api/pictograms/item/[name]", res);
    expectCacheable(res);
    const none = await guest().get(`/api/pictograms/item/${encodeURIComponent(`contract nothing ${RUN}`)}`);
    expect(expectContract("GET /api/pictograms/item/[name]", none).svg).toBeNull();
  });

  it("item: a draft item's pictogram is never served", async () => {
    const draft = await insertDraftItem();
    try {
      await getDb()
        .update(schema.items)
        .set({ pictogram: '<path d="M0 0h32v32H0z"/>' })
        .where(eq(schema.items.slug, draft.slug));
      const res = await guest().get(`/api/pictograms/item/${encodeURIComponent(draft.name)}`);
      expect(expectContract("GET /api/pictograms/item/[name]", res).svg).toBeNull();
    } finally {
      await draft.remove();
    }
  });
});

describe("sign-in request", () => {
  // Only @example.test addresses. Outside production the server logs the
  // sign-in code instead of mailing it (src/lib/auth.ts sendVerificationOTP),
  // and the signed-in helpers below only work against a non-production
  // server (dev login 404s in production), so nothing is ever sent.
  const request = (c: Client, body: unknown) => c.post("/api/sign-in/request", body);

  it("refuses a missing or blank email, and bad JSON", async () => {
    const c = guest();
    expectError(await request(c, {}), 400);
    expectError(await request(c, { email: "   " }), 400);
    expectError(await request(c, "{not json"), 400);
  });

  // T-0511: a non-string email used to throw in the route and answer 500.
  it("T-0511: a non-string email is 400, not 500", async () => {
    expectError(await request(guest(), { email: 42 }), 400);
  });

  // T-0536: the route checks the format itself, so this is 400 with the
  // invite gate on or off. With INVITES_REQUIRED=1 (the local default) the
  // invite check would also refuse it; the gate-off case is covered by
  // src/app/api/sign-in/request/route.test.ts.
  it("refuses a malformed email", async () => {
    const res = await request(guest(), { email: "not-an-email" });
    expectError(res, 400);
    expect((res.json as { error: string }).error).not.toMatch(/invite/i);
  });

  it.runIf(process.env.INVITES_REQUIRED === "1")("a new email without a valid invite is 400", async () => {
    const email = `contract-signin-${RUN}@example.test`;
    expectError(await request(guest(), { email }), 400);
    expectError(await request(guest(), { email, invite: "NOT-A-CODE" }), 400);
  });

  it("a returning player gets a code (logged, never mailed outside production; an old link request too)", async () => {
    const c = await user("signin");
    signInEmails.push(c.email!);
    const res = await request(guest(), { email: c.email!.toUpperCase(), callbackURL: "/link", method: "link" });
    const body = expectContract("POST /api/sign-in/request", res);
    expect(body).toEqual({ ok: true });
  });
});
