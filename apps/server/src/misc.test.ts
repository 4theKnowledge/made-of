/**
 * apps/server: the small routes (T-0567): site banner, feedback, email
 * unsubscribe, build version and Combine theme completions. Sessions are
 * stubbed at src/lib/request-session (x-test-user stands in for a session
 * cookie, x-test-role for its role) and the database is a queue of canned
 * results; the contract suite runs the real queries.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { resetAllLimiters } from "@/api/rate-limit";
import { ENGINE_REVISION, ENGINE_VERSION } from "@/combine/engine";
import { MIN_APP_VERSION } from "@/lib/app-version";
import { setPref } from "@/lib/notifications/prefs";
import { signUnsubscribe } from "@/lib/notifications/token";
import { createApp } from "./app";
import { PROXIED_SOURCES } from "./proxied";
import { MISC_ROUTES } from "./routes/misc";

vi.mock("@/lib/request-session", () => {
  const sessionFor = async (h: Headers) => {
    const id = h.get("x-test-user");
    return id ? { user: { id, role: h.get("x-test-role") ?? "user" }, session: {} } : null;
  };
  return {
    getSessionFor: vi.fn(sessionFor),
    sessionUserId: vi.fn(async (h: Headers) => (await sessionFor(h))?.user.id ?? null),
  };
});
vi.mock("@/lib/notifications/prefs", () => ({ setPref: vi.fn() }));
vi.mock("@/graph/live", () => ({ getLiveSnapshot: async () => ({ snapshot: {} }) }));
vi.mock("@/combine/season", () => ({ loadSeason: vi.fn(async () => null) }));
vi.mock("@/combine/data", () => ({
  buildThemeBundle: () => ({ outputs: ["i2", "i3"], base: ["i1"] }),
}));

/** Fake database: every awaited query takes the next queued result (rows,
 *  or an error to throw); inserted values are recorded. */
const db = vi.hoisted(() => ({ queue: [] as unknown[], inserts: [] as unknown[] }));
vi.mock("@/db/client", async (importOriginal) => {
  const next = async () => {
    const r = db.queue.shift();
    if (r instanceof Error) throw r;
    return r ?? [];
  };
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "from", "where", "orderBy", "insert"]) chain[m] = () => chain;
  chain.values = (v: unknown) => (db.inserts.push(v), chain);
  chain.limit = next;
  chain.returning = next;
  chain.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => next().then(res, rej);
  return { ...(await importOriginal<typeof import("@/db/client")>()), getDb: () => chain };
});

const app = createApp();
let ip = 0;
const SECRET = "test-unsubscribe-secret-0123456789";

beforeAll(() => {
  process.env.NOTIFICATION_UNSUBSCRIBE_SECRET = SECRET;
});
afterEach(() => {
  vi.clearAllMocks();
  resetAllLimiters();
  db.queue = [];
  db.inserts = [];
});

function call(
  method: string,
  path: string,
  opts: { user?: string; role?: string; body?: unknown; ip?: string } = {},
) {
  ip += 1;
  const headers: Record<string, string> = { "cf-connecting-ip": opts.ip ?? `10.6.0.${ip}` };
  if (opts.user) headers["x-test-user"] = opts.user;
  if (opts.role) headers["x-test-role"] = opts.role;
  if (opts.body !== undefined && typeof opts.body !== "string") headers["content-type"] = "application/json";
  const body = opts.body === undefined ? undefined : typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
  return app.request(`http://localhost:4000${path}`, { method, headers, body });
}

const ROUTES: [string, string[]][] = [
  ["/api/banners/active", ["GET"]],
  ["/api/feedback", ["POST"]],
  ["/api/forge/progress", ["GET", "POST"]],
  ["/api/me/combine/theme-completion", ["GET", "POST"]],
  ["/api/notifications/unsubscribe", ["POST"]],
  ["/api/version", ["GET"]],
];

it("every route is served and proxied", () => {
  expect(MISC_ROUTES.map(([p]) => p)).toEqual(ROUTES.map(([p]) => p));
  for (const [p] of ROUTES) expect(PROXIED_SOURCES).toContain(p);
});

it.each(ROUTES)("%s: other methods are 405", async (path, methods) => {
  const other = ["GET", "POST", "PUT", "PATCH", "DELETE"].find((m) => !methods.includes(m))!;
  expect((await call(other, path)).status).toBe(405);
});

it("GET /api/version names the build and the version gate (T-0578)", async () => {
  const res = await call("GET", "/api/version");
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(await res.json()).toEqual({
    version: expect.any(String),
    engineVersion: ENGINE_VERSION,
    engineRevision: ENGINE_REVISION,
    minAppVersion: MIN_APP_VERSION,
  });
});

describe("GET /api/banners/active", () => {
  const banner = (audience: string) => ({
    id: "b1",
    body: "Hello",
    severity: "info",
    dismissible: true,
    audience,
    status: "live",
    createdAt: new Date(),
  });
  const active = async (rows: unknown[], opts: { user?: string; role?: string } = {}) => {
    db.queue = [rows];
    return ((await (await call("GET", "/api/banners/active", opts)).json()) as { banner: unknown }).banner;
  };

  it("null with no live banner", async () => {
    expect(await active([])).toBeNull();
  });

  it("only display fields, and only to its audience", async () => {
    expect(await active([banner("everyone")])).toEqual({ id: "b1", body: "Hello", severity: "info", dismissible: true });
    expect(await active([banner("signed_in")])).toBeNull();
    expect(await active([banner("signed_in")], { user: "u1" })).toMatchObject({ id: "b1" });
    expect(await active([banner("signed_out")])).toMatchObject({ id: "b1" });
    expect(await active([banner("signed_out")], { user: "u1" })).toBeNull();
    expect(await active([banner("admins_only")], { user: "u1" })).toBeNull();
    expect(await active([banner("admins_only")], { user: "u1", role: "admin" })).toMatchObject({ id: "b1" });
  });
});

describe("POST /api/feedback", () => {
  const send = (body: unknown, user?: string, from?: string) => {
    db.queue = [[{ id: "f1" }]];
    return call("POST", "/api/feedback", { body, user, ip: from });
  };

  it("stores each type's known fields, trimmed, attributed when signed in", async () => {
    const cases: [unknown, unknown][] = [
      [{ type: "other", payload: { note: "  hi  ", email: "x@y.z" }, url: "  /link  " }, { note: "hi" }],
      [{ type: "suggest_item", payload: { name: "Widget" } }, { name: "Widget" }],
      [{ type: "suggest_item", payload: { name: "Widget", context: "ctx" } }, { name: "Widget", context: "ctx" }],
      [
        { type: "suggest_recipe", payload: { inputs: [" water ", 3, "", "flour"], output: "dough", note: "n" } },
        { inputs: ["water", "flour"], output: "dough", note: "n" },
      ],
      [{ type: "suggest_recipe", payload: { inputs: ["water"] } }, { inputs: ["water"] }],
      [
        { type: "report", payload: { note: "n", category: "wrong", recipeId: "r", itemId: "i", recipeInputs: ["a"] } },
        { category: "wrong", note: "n", recipeId: "r", itemId: "i", recipeInputs: ["a"] },
      ],
      [{ type: "report", payload: { itemId: "i" } }, { itemId: "i" }],
    ];
    for (const [body, payload] of cases) {
      const res = await send(body, "u1");
      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({ ok: true, id: "f1" });
      expect(db.inserts.pop()).toMatchObject({ payload, userId: "u1" });
    }
    await send({ type: "other", payload: { note: "x" }, url: "  /link  " });
    expect(db.inserts.pop()).toMatchObject({ userId: null, url: "/link" });
  });

  it("caps a recipe's inputs at eight", async () => {
    await send({ type: "suggest_recipe", payload: { inputs: Array.from({ length: 12 }, (_, i) => `x${i}`) } }, "u1");
    expect((db.inserts.pop() as { payload: { inputs: string[] } }).payload.inputs).toHaveLength(8);
  });

  it("refuses bad JSON, unknown types, empty payloads; recipe ideas need sign-in", async () => {
    const err = async (body: unknown, status: number, error: string, user?: string) => {
      const res = await send(body, user);
      expect(res.status, JSON.stringify(body)).toBe(status);
      expect(await res.json()).toEqual({ error });
    };
    await err("{nope", 400, "invalid_json");
    await err({ type: "praise", payload: {} }, 400, "invalid_type");
    await err({ type: "suggest_recipe", payload: { inputs: ["a"] } }, 401, "auth_required");
    await err({ type: "suggest_recipe", payload: { inputs: "a" } }, 400, "invalid_payload", "u1");
    await err({ type: "suggest_item", payload: { name: "  " } }, 400, "invalid_payload");
    await err({ type: "report", payload: { category: "only" } }, 400, "invalid_payload");
    await err({ type: "other", payload: null }, 400, "invalid_payload");
    expect(db.inserts).toEqual([]);
  });

  it("10 an hour per visitor, then 429", async () => {
    for (let i = 0; i < 10; i++) expect((await send({ type: "x" }, undefined, "10.6.9.9")).status).toBe(400);
    expect((await send({ type: "x" }, undefined, "10.6.9.9")).status).toBe(429);
  });
});

describe("POST /api/notifications/unsubscribe", () => {
  const link = (u = "u1") =>
    new URLSearchParams({ u, k: "daily_reminder", c: "email", s: signUnsubscribe(u, "daily_reminder", "email", SECRET)! });

  it("refuses a bad signature, kind or channel and changes nothing", async () => {
    const bad = link();
    bad.set("s", "x");
    const res = await call("POST", `/api/notifications/unsubscribe?${bad}`);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_link" });
    expect((await call("POST", "/api/notifications/unsubscribe?k=nope&c=email")).status).toBe(400);
    expect(setPref).not.toHaveBeenCalled();
  });

  it("one-click (RFC 8058): 200 and the pref is off", async () => {
    db.queue = [[{ id: "u1" }]];
    const res = await call("POST", `/api/notifications/unsubscribe?${link()}`, { body: "List-Unsubscribe=One-Click" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(setPref).toHaveBeenCalledWith("u1", "daily_reminder", "email", false);
  });

  it("the confirm button: 303 back to the page with done=1 and rate-limit headers; a deleted account still succeeds", async () => {
    db.queue = [[]];
    const res = await call("POST", `/api/notifications/unsubscribe?${link("gone")}`);
    expect(res.status).toBe(303);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/notifications/unsubscribe");
    expect(loc.searchParams.get("done")).toBe("1");
    expect(loc.searchParams.get("u")).toBe("gone");
    expect(res.headers.get("x-ratelimit-remaining")).toBe("19");
    expect(setPref).not.toHaveBeenCalled();
  });
});

describe("/api/me/combine/theme-completion", () => {
  const PATH = "/api/me/combine/theme-completion";
  const complete = (body: unknown, queue: unknown[]) => {
    db.queue = queue;
    return call("POST", PATH, { user: "u1", body });
  };
  const theme = [{ code: "everyday", collectionVersion: 3 }];
  const all = [{ itemId: "i1" }, { itemId: "i2" }, { itemId: "i3" }];

  it("401 signed out, both methods", async () => {
    expect((await call("GET", PATH)).status).toBe(401);
    expect(await (await call("POST", PATH, { body: {} })).text()).toBe("Unauthorized");
  });

  it("GET: the caller's completions, oldest first, with defaults for odd rows", async () => {
    db.queue = [
      [
        { ref: "everyday", createdAt: new Date("2026-12-01T00:00:00Z"), result: { version: 2, itemCount: 40 } },
        { ref: "everything", createdAt: new Date("2026-12-02T00:00:00Z"), result: null },
      ],
    ];
    expect(await (await call("GET", PATH, { user: "u1" })).json()).toEqual({
      completions: [
        { themeCode: "everyday", completedVersion: 2, completedAt: "2026-12-01T00:00:00.000Z", itemCount: 40 },
        { themeCode: "everything", completedVersion: 0, completedAt: "2026-12-02T00:00:00.000Z", itemCount: 0 },
      ],
    });
  });

  it("POST: refuses bad input and unknown themes", async () => {
    expect(await (await complete("{nope", [])).json()).toEqual({ error: "invalid_json" });
    expect(await (await complete({ version: 1 }, [])).json()).toEqual({ error: "themeCode_required" });
    expect(await (await complete({ themeCode: "everyday", version: -1 }, [])).json()).toEqual({ error: "invalid_version" });
    const missing = await complete({ themeCode: "nope", version: 1 }, [[]]);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "theme_not_found" });
  });

  it("POST: 409 on a stale version, 403 while items are missing", async () => {
    const stale = await complete({ themeCode: "everyday", version: 2 }, [theme, all]);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: "version_mismatch", currentVersion: 3 });
    const short = await complete({ themeCode: "everyday", version: 3 }, [theme, all.slice(0, 2)]);
    expect(short.status).toBe(403);
    expect(await short.json()).toMatchObject({ error: "not_complete", missing: ["i3"] });
  });

  it("POST: records a completion once; a repeat answers the first", async () => {
    const at = new Date("2026-12-05T00:00:00Z");
    const first = await complete({ themeCode: "everyday", version: 3 }, [theme, all, [], [{ createdAt: at }]]);
    expect(await first.json()).toEqual({
      ok: true,
      alreadyRecorded: false,
      completedVersion: 3,
      itemCount: 3,
      completedAt: at.toISOString(),
    });
    expect(db.inserts[0]).toMatchObject({ userId: "u1", kind: "combine-theme-complete", ref: "everyday", result: { version: 3, itemCount: 3 } });

    const again = await complete({ themeCode: "everyday", version: 3 }, [theme, all, [{ id: "p1", createdAt: at }]]);
    expect(await again.json()).toMatchObject({ ok: true, alreadyRecorded: true, completedAt: at.toISOString() });
    expect(db.inserts).toHaveLength(1);
  });
});
