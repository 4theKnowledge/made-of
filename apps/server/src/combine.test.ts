/**
 * apps/server: the Combine group (T-0566). Every /api/combine/* route file
 * is in the server's table and proxied; the thin-client routes (move, item,
 * book, tutorial) are open to real callers and owner-checked (T-0586), with
 * moves rate-limited per owner + IP; signed-out and identity-less calls are refused before any query; and a
 * guest's first /runs/start mints the signed `madeof_anon` cookie, which
 * then identifies them on later calls. Sessions are stubbed at
 * src/lib/request-session (x-test-user / x-test-role stand in for a session
 * cookie), the run store and engine entry points are stubbed, and the
 * database throws if touched. Real runs are played over HTTP on :3000 and
 * :4000 in the contract suite.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createRun, getActiveRun, getRunForOwner, listActiveRuns } from "@/combine/run-store";
import { resetAllLimiters } from "@/api/rate-limit";
import { createApp } from "./app";
import { PROXIED_SOURCES } from "./proxied";
import { COMBINE_ROUTES } from "./routes/combine";
import { methodsOf } from "./routes/mount";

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

vi.mock("@/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/db/client")>()),
  getDb: () => {
    throw new Error("database touched");
  },
}));

vi.mock("@/combine/run-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/combine/run-store")>()),
  createRun: vi.fn(),
  getActiveRun: vi.fn(async () => null),
  getRunForOwner: vi.fn(async () => null),
  listActiveRuns: vi.fn(async () => []),
  getLatestStaleDailyRun: vi.fn(async () => null),
  saveRunCheckpoint: vi.fn(),
  saveRunMove: vi.fn(),
  markRunStarted: vi.fn(async () => null),
  endRun: vi.fn(),
  invalidateRun: vi.fn(),
}));

vi.mock("@/combine/server-engine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/combine/server-engine")>()),
  bundleForRun: vi.fn(async () => ({})),
  dailyManifestForRun: vi.fn(async () => null),
  loadLifetimeKnown: vi.fn(async () => []),
  newServerGame: vi.fn(() => ({ score: 0 })),
}));

// Run pinning (T-0767) stores the bundle in Postgres; tested against the
// database in src/combine/__tests__/bundle-pin.test.ts.
vi.mock("@/combine/bundle-pin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/combine/bundle-pin")>()),
  pinLiveBundle: vi.fn(async () => ({ key: "k".repeat(32), bundle: {}, serialised: {} })),
  bundleForStoredRun: vi.fn(async () => ({})),
}));

const DEV_KEY = "combine-test-dev-key";
const RUN = "00000000-0000-4000-8000-000000000000";
const app = createApp();
let ip = 0;

beforeAll(() => {
  process.env.COMBINE_SIGNING_SECRET ??= "combine-test-signing-secret-123";
});

afterEach(() => {
  resetAllLimiters();
  vi.clearAllMocks();
  delete process.env.DEV_LOGIN_KEY;
});

function call(
  method: string,
  path: string,
  opts: { user?: string; body?: unknown; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = { "cf-connecting-ip": `10.11.0.${++ip % 250}`, ...opts.headers };
  if (opts.user) headers["x-test-user"] = opts.user;
  let body: string | undefined;
  if (method !== "GET") {
    headers["content-type"] = "application/json";
    body = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body ?? {});
  }
  return app.request(path, { method, headers, body });
}

/** `METHOD /api/combine/...` for every Next route file (the fallback). */
function nextCombineRoutes(): string[] {
  const root = join(__dirname, "../../../src/app/api");
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name === "route.ts") {
        const path = "/api/" + relative(root, dir).split(sep).join("/").replace(/\[(\w+)\]/g, ":$1");
        const m = /export const \{([^}]+)\} = handlers;/.exec(readFileSync(p, "utf8"));
        expect(m, p).not.toBeNull();
        for (const method of m![1].split(",")) out.push(`${method.trim()} ${path}`);
      }
    }
  };
  walk(join(root, "combine"));
  return out.sort();
}

describe("combine route table", () => {
  it("covers every route file and method, every one served and proxied", () => {
    const table = COMBINE_ROUTES.flatMap(([p, mod]) => methodsOf(mod).map((m) => `${m} ${p}`)).sort();
    expect(table).toEqual(nextCombineRoutes());
    expect(COMBINE_ROUTES).toHaveLength(20);
    const served = new Set(app.routes.map((r) => `${r.method} ${r.path}`));
    for (const route of table) expect(served, route).toContain(route);
    for (const [pattern] of COMBINE_ROUTES) expect(PROXIED_SOURCES).toContain(pattern);
    expect(PROXIED_SOURCES.filter((s) => s.startsWith("/api/combine/"))).toHaveLength(COMBINE_ROUTES.length);
  });

  it("a method the route file doesn't export is a 405 with no body, as on Next", async () => {
    for (const [method, path] of [
      ["GET", "/api/combine/runs/start"],
      ["DELETE", "/api/combine/collection"],
      ["PUT", `/api/combine/runs/${RUN}/finish`],
    ]) {
      const res = await call(method, path);
      expect(res.status, `${method} ${path}`).toBe(405);
      expect(await res.text()).toBe("");
    }
  });
});

describe("thin-client routes (open since T-0586)", () => {
  const gated: Array<[string, string]> = [
    ["GET", `/api/combine/runs/${RUN}/move`],
    ["POST", `/api/combine/runs/${RUN}/move`],
    ["GET", `/api/combine/runs/${RUN}/item?item=x`],
    ["GET", `/api/combine/runs/${RUN}/evidence?item=x`],
    ["GET", `/api/combine/runs/${RUN}/book`],
    ["POST", "/api/combine/tutorial"],
  ];

  it("a production-shaped call (origin lock, no dev key) checks identity and the run", async () => {
    const prod = { "x-origin-lock": "anything" };
    for (const [method, path] of gated.slice(0, 4)) {
      const anon = await call(method, path, { headers: prod, body: { seq: 1, action: { type: "hint" } } });
      expect(anon.status, `${method} ${path}`).toBe(401);
      expect(await anon.json()).toEqual({ error: "no identity" });
      const mine = await call(method, path, { headers: prod, user: "u1", body: { seq: 1, action: { type: "hint" } } });
      expect(mine.status, `${method} ${path}`).toBe(404);
      expect(await mine.json()).toEqual({ error: "run not found" });
    }
    expect(getRunForOwner).toHaveBeenCalledWith(RUN, { kind: "user", id: "u1" });
  });

  it("with the dev key the run routes check identity and the run", async () => {
    process.env.DEV_LOGIN_KEY = DEV_KEY;
    const dev = { "x-dev-key": DEV_KEY };
    for (const [method, path] of gated.slice(0, 4)) {
      const anon = await call(method, path, { headers: dev, body: { seq: 1, action: { type: "hint" } } });
      expect(anon.status, `${method} ${path}`).toBe(401);
      expect(await anon.json()).toEqual({ error: "no identity" });
      const mine = await call(method, path, { headers: dev, user: "u1", body: { seq: 1, action: { type: "hint" } } });
      expect(mine.status, `${method} ${path}`).toBe(404);
      expect(await mine.json()).toEqual({ error: "run not found" });
    }
    expect(getRunForOwner).toHaveBeenCalledWith(RUN, { kind: "user", id: "u1" });
  });

  it("the tutorial answers with no dev key", async () => {
    const res = await call("POST", "/api/combine/tutorial", { headers: { "x-origin-lock": "anything" }, body: { lesson: 0, log: "x" } });
    expect(res.status).toBe(400);
  });

  it("moves are rate-limited per owner: 429 with Retry-After past the burst", async () => {
    const statuses: number[] = [];
    let retry: string | null = null;
    for (let i = 0; i < 25; i++) {
      const res = await call("POST", `/api/combine/runs/${RUN}/move`, { user: "burst-owner", headers: { "cf-connecting-ip": "10.12.0.1" }, body: { seq: 1, action: { type: "hint" } } });
      statuses.push(res.status);
      if (res.status === 429) retry = res.headers.get("retry-after");
    }
    expect(statuses.filter((s) => s === 404).length).toBe(20);
    expect(statuses.filter((s) => s === 429).length).toBe(5);
    expect(Number(retry)).toBeGreaterThanOrEqual(1);
  });

  it("with the dev key the tutorial replays (no identity needed)", async () => {
    process.env.DEV_LOGIN_KEY = DEV_KEY;
    const res = await call("POST", "/api/combine/tutorial", { headers: { "x-dev-key": DEV_KEY }, body: { lesson: 0, log: "x" } });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid log" });
  });
});

describe("identity and sign-in gates, before any query", () => {
  it.each([
    ["GET", "/api/combine/collection"],
    ["POST", "/api/combine/reactions"],
    ["GET", "/api/combine/tutorial-seen"],
    ["POST", "/api/combine/tutorial-seen"],
  ])("%s %s: 401 signed out", async (method, path) => {
    const res = await call(method, path);
    expect(res.status).toBe(401);
    expect(await res.text()).toBe("Unauthorized");
  });

  it("the retired collection writer is 410 for everyone", async () => {
    const res = await call("POST", "/api/combine/collection", { user: "u1" });
    expect(res.status).toBe(410);
    expect(await res.json()).toMatchObject({ error: "gone" });
  });

  it.each(["checkpoint", "finish", "finalize-legacy", "finalize-stale", "start-daily"])(
    "POST /runs/:id/%s: 401 with no session and no guest cookie",
    async (what) => {
      const res = await call("POST", `/api/combine/runs/${RUN}/${what}`, { body: { baseEventCount: 0, actions: [] } });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "no identity" });
      expect(res.headers.get("set-cookie")).toBeNull();
    },
  );

  it("reads that mustn't mint: empty answers, no cookie", async () => {
    const active = await call("GET", "/api/combine/runs/active");
    expect(await active.json()).toEqual({ runs: [] });
    expect(active.headers.get("set-cookie")).toBeNull();
    const stale = await call("GET", "/api/combine/runs/stale-daily");
    expect(await stale.json()).toEqual({ run: null });
    expect(listActiveRuns).not.toHaveBeenCalled();
  });

  it("daily status and leaderboard refuse a bad day before any query", async () => {
    const status = await call("GET", "/api/combine/daily/status?day=nope");
    expect(status.status).toBe(400);
    expect(await status.json()).toEqual({ error: "invalid_day" });
    const board = await call("GET", "/api/combine/daily/leaderboard?day=nope");
    expect(board.status).toBe(400);
    expect(await board.json()).toEqual({ error: "Invalid day" });
    expect(board.headers.get("x-ratelimit-remaining")).toBe("29");
  });
});

describe("POST /api/combine/runs/start", () => {
  const row = (owner: string) => ({
    id: RUN,
    seed: 7,
    stateJson: { score: 0, owner },
    eventCount: 0,
    epoch: 1,
    startedAt: null,
  });

  it("a guest's first start mints the signed cookie, which identifies them after", async () => {
    vi.mocked(createRun).mockImplementation(async (args) => row(args.owner.id) as never);
    const res = await call("POST", "/api/combine/runs/start", { body: { mode: "endless", theme: "everything" } });
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(
      /^madeof_anon=([0-9a-f-]{36})\.[\w-]+; Path=\/; Expires=[^;]+ GMT; Max-Age=31536000; HttpOnly; SameSite=lax$/,
    );
    const anonId = /^madeof_anon=([0-9a-f-]{36})\./.exec(cookie)![1];
    expect(vi.mocked(createRun).mock.calls[0][0].owner).toEqual({ kind: "anon", id: anonId });
    expect(await res.json()).toMatchObject({ runId: RUN, seed: 7, resumed: false });

    const pair = cookie.split(";")[0];
    await call("GET", "/api/combine/runs/active", { headers: { cookie: `other=1; ${pair}` } });
    expect(listActiveRuns).toHaveBeenCalledWith({ kind: "anon", id: anonId });

    // A tampered signature is no identity, so nothing is listed.
    vi.mocked(listActiveRuns).mockClear();
    const tampered = await call("GET", "/api/combine/runs/active", { headers: { cookie: `${pair}x` } });
    expect(await tampered.json()).toEqual({ runs: [] });
    expect(listActiveRuns).not.toHaveBeenCalled();
  });

  it("a bad body still carries the minted cookie, as Next's cookie store did", async () => {
    const res = await call("POST", "/api/combine/runs/start", { body: { mode: "nope", theme: "everything" } });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid mode" });
    expect(res.headers.get("set-cookie")).toMatch(/^madeof_anon=/);
  });

  it("a signed-in player gets no cookie and resumes their run", async () => {
    vi.mocked(getActiveRun).mockResolvedValueOnce(row("u1") as never);
    const res = await call("POST", "/api/combine/runs/start", { user: "u1", body: { mode: "endless", theme: "everything" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await res.json()).toMatchObject({ runId: RUN, resumed: true, state: { owner: "u1" } });
    expect(getActiveRun).toHaveBeenCalledWith({ kind: "user", id: "u1" }, "endless", "everything", null);
    expect(createRun).not.toHaveBeenCalled();
  });
});
