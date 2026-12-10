/**
 * apps/server: the rest of the account API (T-0567): DELETE /api/account,
 * handle, notifications, stats and timezone. Every route answers 401
 * signed out (plain "Unauthorized", as Next sent it) before touching the
 * database, and 405 for a method it doesn't serve. Sessions are stubbed at
 * src/lib/request-session (x-test-user stands in for a session cookie) and
 * the stores are stubbed; the contract and e2e suites run the real queries.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { resetAllLimiters } from "@/api/rate-limit";
import { deleteAccount } from "@/lib/account-delete";
import { getPrefs, setPref, setTimezone } from "@/lib/notifications/prefs";
import { loadAccountStats } from "@/lib/stats/load";
import { createApp } from "./app";
import { PROXIED_SOURCES } from "./proxied";
import { ACCOUNT_ROUTES } from "./routes/account";

vi.mock("@/lib/request-session", () => {
  const sessionFor = async (h: Headers) => {
    const id = h.get("x-test-user");
    return id ? { user: { id }, session: {} } : null;
  };
  return {
    getSessionFor: vi.fn(sessionFor),
    sessionUserId: vi.fn(async (h: Headers) => (await sessionFor(h))?.user.id ?? null),
  };
});
vi.mock("@/lib/stats/load", () => ({ loadAccountStats: vi.fn() }));
vi.mock("@/lib/account-delete", () => ({ deleteAccount: vi.fn() }));
vi.mock("@/lib/notifications/prefs", () => ({
  getPrefs: vi.fn(async () => [{ kind: "daily_reminder", channel: "email", enabled: true, isDefault: true }]),
  setPref: vi.fn(),
  setTimezone: vi.fn(),
}));
const signOut = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ getAuth: () => ({ api: { signOut } }) }));

/** A fake database for the handle routes: each query in order takes the
 *  next queued result (rows, or an error to throw). */
const db = vi.hoisted(() => ({ queue: [] as unknown[], updates: [] as unknown[] }));
vi.mock("@/db/client", async (importOriginal) => {
  const next = async () => {
    const r = db.queue.shift();
    if (r instanceof Error) throw r;
    return r ?? [];
  };
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "from", "where", "update"]) chain[m] = () => chain;
  chain.set = (v: unknown) => (db.updates.push(v), chain);
  chain.limit = next;
  chain.returning = next;
  return { ...(await importOriginal<typeof import("@/db/client")>()), getDb: () => chain };
});

const app = createApp();
let ip = 0;
afterEach(() => {
  vi.clearAllMocks();
  resetAllLimiters();
  db.queue = [];
  db.updates = [];
});

function call(method: string, path: string, opts: { user?: string; body?: unknown } = {}) {
  ip += 1;
  const headers: Record<string, string> = { "cf-connecting-ip": `10.8.0.${ip}` };
  if (opts.user) headers["x-test-user"] = opts.user;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const body = opts.body === undefined ? undefined : typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
  return app.request(path, { method, headers, body });
}

const ROUTES: [string, string[]][] = [
  ["/api/account", ["DELETE"]],
  ["/api/account/collections", ["GET"]],
  ["/api/account/combine", ["GET"]],
  ["/api/account/handle", ["POST", "PATCH"]],
  ["/api/account/notifications", ["GET", "PUT"]],
  ["/api/account/stats", ["GET"]],
  ["/api/account/timezone", ["POST"]],
];

it("every account route is served and proxied", () => {
  expect(ACCOUNT_ROUTES.map(([p]) => p)).toEqual(ROUTES.map(([p]) => p));
  for (const [p] of ROUTES) expect(PROXIED_SOURCES).toContain(p);
});

describe.each(ROUTES)("%s", (path, methods) => {
  it.each(methods)("%s: 401 signed out, before any store", async (method) => {
    const res = await call(method, path, { body: method === "GET" || method === "DELETE" ? undefined : {} });
    expect(res.status).toBe(401);
    if (!path.endsWith("/collections") && !path.endsWith("/combine")) {
      expect(res.headers.get("content-type")).toBe("text/plain;charset=UTF-8");
      expect(await res.text()).toBe("Unauthorized");
    }
    expect(deleteAccount).not.toHaveBeenCalled();
    expect(loadAccountStats).not.toHaveBeenCalled();
    expect(getPrefs).not.toHaveBeenCalled();
    expect(db.updates).toEqual([]);
  });

  it("other methods: 405 with no body, as Next answers", async () => {
    const other = ["GET", "POST", "PUT", "PATCH", "DELETE"].find((m) => !methods.includes(m))!;
    const res = await call(other, path, { user: "u1" });
    expect(res.status).toBe(405);
    expect(await res.text()).toBe("");
  });
});

describe("DELETE /api/account", () => {
  it("deletes the caller's account and passes on Better Auth's cookie clearing", async () => {
    signOut.mockResolvedValue({
      headers: new Headers([
        ["set-cookie", "madeof.session_token=; Max-Age=0; Path=/"],
        ["set-cookie", "madeof.session_data=; Max-Age=0; Path=/"],
      ]),
    });
    const res = await call("DELETE", "/api/account", { user: "u1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(deleteAccount).toHaveBeenCalledWith("u1");
    expect(signOut).toHaveBeenCalledWith(expect.objectContaining({ returnHeaders: true }));
    expect(res.headers.getSetCookie()).toEqual([
      "madeof.session_token=; Max-Age=0; Path=/",
      "madeof.session_data=; Max-Age=0; Path=/",
    ]);
  });

  it("still 200 when clearing the cookies fails: the account is gone either way", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    signOut.mockRejectedValue(new Error("no session"));
    const res = await call("DELETE", "/api/account", { user: "u1" });
    expect(res.status).toBe(200);
    expect(deleteAccount).toHaveBeenCalledWith("u1");
    expect(res.headers.getSetCookie()).toEqual([]);
    log.mockRestore();
  });
});

describe("GET /api/account/stats", () => {
  it("the caller's stats", async () => {
    vi.mocked(loadAccountStats).mockResolvedValue({ combine: { totalRuns: 3 } } as never);
    const res = await call("GET", "/api/account/stats", { user: "u1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ combine: { totalRuns: 3 } });
    expect(loadAccountStats).toHaveBeenCalledWith("u1");
  });
});

describe("/api/account/notifications", () => {
  const PREFS = [{ kind: "daily_reminder", channel: "email", enabled: true, isDefault: true }];

  it("GET: the caller's settings", async () => {
    const res = await call("GET", "/api/account/notifications", { user: "u1" });
    expect(await res.json()).toEqual({ prefs: PREFS });
    expect(getPrefs).toHaveBeenCalledWith("u1");
  });

  it("PUT: stores one choice and answers the new settings, rate-limited per user", async () => {
    const res = await call("PUT", "/api/account/notifications", {
      user: "u1",
      body: { kind: "daily_reminder", channel: "email", enabled: false },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ prefs: PREFS });
    expect(setPref).toHaveBeenCalledWith("u1", "daily_reminder", "email", false);
    expect(res.headers.get("x-ratelimit-remaining")).toBe("19");
  });

  it("PUT: refuses bad JSON, unknown kinds or channels and a non-boolean", async () => {
    const put = (body: unknown) => call("PUT", "/api/account/notifications", { user: "u1", body });
    expect(await (await put("{nope")).json()).toEqual({ error: "Invalid JSON" });
    const unknown = await put({ kind: "weekly", channel: "email", enabled: true });
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toEqual({ error: "Unknown kind or channel" });
    expect((await put({ kind: "daily_reminder", channel: "push", enabled: true })).status).toBe(400);
    const notBool = await put({ kind: "daily_reminder", channel: "email", enabled: "no" });
    expect(await notBool.json()).toEqual({ error: "enabled must be a boolean" });
    expect(setPref).not.toHaveBeenCalled();
  });

  it("PUT: 20 a minute per user, then 429", async () => {
    const put = () =>
      call("PUT", "/api/account/notifications", { user: "busy", body: { kind: "daily_reminder", channel: "email", enabled: true } });
    for (let i = 0; i < 20; i++) expect((await put()).status).toBe(200);
    const res = await put();
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeTruthy();
  });
});

describe("POST /api/account/timezone", () => {
  const post = (body: unknown) => call("POST", "/api/account/timezone", { user: "u1", body });

  it("stores a valid IANA zone, trimmed", async () => {
    const res = await post({ timezone: " Europe/London " });
    expect(await res.json()).toEqual({ ok: true });
    expect(setTimezone).toHaveBeenCalledWith("u1", "Europe/London");
  });

  it("refuses bad JSON and unknown zones", async () => {
    expect(await (await post("{nope")).json()).toEqual({ error: "Invalid JSON" });
    const bad = await post({ timezone: "Mars/Olympus" });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "Invalid timezone" });
    expect((await post({ timezone: 7 })).status).toBe(400);
    expect(setTimezone).not.toHaveBeenCalled();
  });
});

describe("/api/account/handle", () => {
  const VALID = "brave-otter";

  it("POST locks a valid handle once", async () => {
    db.queue = [[{ id: "u1" }]];
    const res = await call("POST", "/api/account/handle", { user: "u1", body: { handle: " Brave-Otter " } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, handle: VALID });
    expect(db.updates[0]).toMatchObject({ handle: VALID });
  });

  it("POST refuses bad JSON and malformed handles before the database", async () => {
    const post = (body: unknown) => call("POST", "/api/account/handle", { user: "u1", body });
    expect(await (await post("{nope")).json()).toEqual({ error: "Invalid JSON" });
    expect(await (await post({ handle: "not a handle" })).json()).toEqual({ error: "Invalid handle" });
    expect((await post({ handle: 4 })).status).toBe(400);
    expect(db.updates).toEqual([]);
  });

  it("POST: 409 when already locked or taken; other errors propagate", async () => {
    const post = () => call("POST", "/api/account/handle", { user: "u1", body: { handle: VALID } });
    db.queue = [[]];
    const locked = await post();
    expect(locked.status).toBe(409);
    expect(await locked.json()).toEqual({ error: "Handle already locked" });

    db.queue = [Object.assign(new Error("dup"), { code: "23505" })];
    expect(await (await post()).json()).toEqual({ error: "Handle already taken" });

    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    db.queue = [new Error("db down")];
    expect((await post()).status).toBe(500);
    log.mockRestore();
  });

  it("PATCH rerolls an unlocked handle, retrying on a clash", async () => {
    db.queue = [[{ lockedAt: null }], Object.assign(new Error("dup"), { code: "23505" }), [], [{ handle: "calm-heron" }]];
    const res = await call("PATCH", "/api/account/handle", { user: "u1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, handle: "calm-heron" });
    expect(db.updates).toHaveLength(3);
  });

  it("PATCH: 404 for a missing user, 409 once locked, 503 when every candidate clashes", async () => {
    db.queue = [[]];
    const missing = await call("PATCH", "/api/account/handle", { user: "u1" });
    expect(missing.status).toBe(404);
    expect(await missing.text()).toBe("Not found");

    db.queue = [[{ lockedAt: new Date() }]];
    expect(await (await call("PATCH", "/api/account/handle", { user: "u1" })).json()).toEqual({ error: "Handle locked" });

    db.queue = [[{ lockedAt: null }]];
    const exhausted = await call("PATCH", "/api/account/handle", { user: "u1" });
    expect(exhausted.status).toBe(503);
    expect(db.updates).toHaveLength(10);
  });

  it("PATCH: a non-unique-violation error propagates", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    db.queue = [[{ lockedAt: null }], new Error("db down")];
    expect((await call("PATCH", "/api/account/handle", { user: "u1" })).status).toBe(500);
    log.mockRestore();
  });
});
