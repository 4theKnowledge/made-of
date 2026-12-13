/**
 * apps/server: the account pages as data (T-0560). GET /api/account/collections
 * and GET /api/account/combine answer 401 signed out, and signed in return
 * the page's view of the caller's own data, in the contract's shape. Sessions
 * are stubbed at src/lib/request-session (x-test-user stands in for a session
 * cookie); the DB loaders are stubbed, so the view logic (codes, sorting,
 * the leaderboard pick, legacy modes) runs here and the queries run in the
 * contract suite.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AccountCollections, AccountCombine } from "@made-of/contract/account";
import { setLiveSnapshotForTesting, type LiveSnapshot } from "@/graph/live";
import { loadAccountCollections } from "@/lib/stats/collections";
import { loadAccountStats } from "@/lib/stats/load";
import { loadCombineRunHistory, type CombineRunHistoryRow } from "@/lib/stats/runs";
import { createApp } from "./app";
import { buildFixture } from "./fixture";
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
vi.mock("@/lib/stats/collections", () => ({ loadAccountCollections: vi.fn() }));
vi.mock("@/lib/stats/load", () => ({ loadAccountStats: vi.fn() }));
vi.mock("@/lib/stats/runs", () => ({ loadCombineRunHistory: vi.fn() }));

/** Theme label rows the fake database returns. */
const themeRows = vi.hoisted(() => ({ rows: [] as { code: string; label: string }[] }));
vi.mock("@/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/db/client")>()),
  getDb: () => ({ select: () => ({ from: () => ({ where: async () => themeRows.rows }) }) }),
}));

const app = createApp();
const COLLECTIONS = "/api/account/collections";
const COMBINE = "/api/account/combine";
let live: LiveSnapshot;

beforeAll(() => {
  live = buildFixture();
  setLiveSnapshotForTesting(live);
});
afterAll(() => setLiveSnapshotForTesting(null));
afterEach(() => {
  vi.clearAllMocks();
  themeRows.rows = [];
});

function get(path: string, user?: string) {
  const headers: Record<string, string> = { "cf-connecting-ip": "10.7.0.1" };
  if (user) headers["x-test-user"] = user;
  return app.request(path, { headers });
}

const tiers = (n: Partial<Record<"F" | "N" | "M" | "C" | "P" | "S", number>> = {}) => ({
  F: 0, N: 0, M: 0, C: 0, P: 0, S: 0, ...n,
});

it("both paths are served and proxied", () => {
  expect(ACCOUNT_ROUTES.map(([p]) => p)).toEqual(expect.arrayContaining([COLLECTIONS, COMBINE]));
  for (const p of [COLLECTIONS, COMBINE]) expect(PROXIED_SOURCES).toContain(p);
});

describe.each([COLLECTIONS, COMBINE])("%s", (path) => {
  it("401 signed out, before any query", async () => {
    const res = await get(path);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
    expect(loadAccountCollections).not.toHaveBeenCalled();
    expect(loadCombineRunHistory).not.toHaveBeenCalled();
  });

  it("POST is not served: 405, as Next answers (T-0567)", async () => {
    const res = await app.request(path, { method: "POST", headers: { "x-test-user": "u1" } });
    expect(res.status).toBe(405);
  });
});

describe(COLLECTIONS, () => {
  it("the caller's discoveries by scope, with app codes and ISO dates", async () => {
    const found = new Date("2026-12-01T10:00:00Z");
    vi.mocked(loadAccountCollections).mockResolvedValue({
      endless: {
        total: 2,
        byTier: tiers({ F: 1, M: 1 }),
        items: [
          { itemId: "i1", slug: "water", name: "water", tier: "M", kind: "substance", symbol: null, pictogram: "<path d='M0 0'/>", firstFoundAt: found },
          // Not in the snapshot yet (just published): no code, still listed.
          { itemId: "i2", slug: "not-in-snapshot", name: "new thing", tier: "F", kind: "x", symbol: "Nt", pictogram: null, firstFoundAt: found },
        ],
      },
      daily: { total: 0, byTier: tiers(), items: [] },
    });

    const res = await get(COLLECTIONS, "u1");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(loadAccountCollections).toHaveBeenCalledWith("u1");
    const body = AccountCollections.response.parse(await res.json());
    expect(body.endless.items.map((i) => i.code)).toEqual([live.itemCodes.toCode("water"), null]);
    expect(body.endless.items[0]).toMatchObject({ slug: "water", firstFoundAt: "2026-12-01T10:00:00.000Z" });
    expect(JSON.stringify(body)).not.toContain("i1"); // no internal item ids
    expect(body.daily).toEqual({ total: 0, byTier: tiers(), items: [] });
  });
});

describe(COMBINE, () => {
  const run = (over: Partial<CombineRunHistoryRow>): CombineRunHistoryRow => ({
    id: "p1",
    theme: "everything",
    themeLabel: "Everything",
    createdAt: new Date("2026-12-10T08:00:00Z"),
    score: 100,
    made: 10,
    mode: "endless",
    chapter: 2,
    startLevel: null,
    season: 3,
    daily: null,
    engineVersion: 9,
    ...over,
  });
  const stats = (over: object = {}) =>
    ({
      combine: {
        bestScoreEver: 900,
        totalScoreEver: 1500,
        totalRuns: 4,
        bestByTheme: { everyday: { bestScore: 300, totalRuns: 1, totalScore: 300 }, everything: { bestScore: 900, totalRuns: 2, totalScore: 1000 } },
        bestByFastTheme: { everything: { bestScore: 200, totalRuns: 1, totalScore: 200 } },
        ...over,
      },
    }) as unknown as Awaited<ReturnType<typeof loadAccountStats>>;

  it("bests sorted high first, theme chips by label, the latest daily's board", async () => {
    vi.mocked(loadCombineRunHistory).mockResolvedValue([
      run({ id: "a", theme: "everyday", themeLabel: "Everyday", mode: "classic" }),
      run({ id: "b", mode: "daily", daily: "2026-12-09", chapter: null }),
      run({ id: "c", mode: "daily", daily: "2026-12-08" }),
    ]);
    vi.mocked(loadAccountStats).mockResolvedValue(stats());
    themeRows.rows = [
      { code: "everything", label: "Everything" },
      { code: "everyday", label: "Everyday" },
    ];

    const res = await get(COMBINE, "u1");
    expect(res.status).toBe(200);
    expect(loadCombineRunHistory).toHaveBeenCalledWith("u1", 50);
    const body = AccountCombine.response.parse(await res.json());
    expect(body.bests).toEqual({
      bestScoreEver: 900,
      totalScoreEver: 1500,
      totalRuns: 4,
      byTheme: [
        { theme: "everything", bestScore: 900 },
        { theme: "everyday", bestScore: 300 },
      ],
      byFastTheme: [{ theme: "everything", bestScore: 200, totalRuns: 1 }],
    });
    expect(body.themes).toEqual([
      { code: "everyday", label: "Everyday" },
      { code: "everything", label: "Everything" },
    ]);
    expect(body.leaderboard).toEqual({ day: "2026-12-09", theme: "everything", themeLabel: "Everything" });
    expect(body.runs.map((r) => r.mode)).toEqual(["endless", "daily", "daily"]);
    expect(body.runs[0]).toEqual({
      id: "a",
      theme: "everyday",
      themeLabel: "Everyday",
      mode: "endless",
      daily: null,
      chapter: 2,
      score: 100,
      made: 10,
      createdAt: "2026-12-10T08:00:00.000Z",
    });
    // Nothing from the engine: no seeds, seasons or engine stamps.
    const text = JSON.stringify(body);
    for (const key of ["seed", "rng", "state", "season", "engineVersion"]) expect(text).not.toContain(`"${key}"`);
  });

  it("no board when the latest daily's theme has none; a theme without a row keeps its code", async () => {
    vi.mocked(loadCombineRunHistory).mockResolvedValue([run({ theme: "kitchen", themeLabel: "kitchen", mode: "daily", daily: "2026-12-09" })]);
    vi.mocked(loadAccountStats).mockResolvedValue(stats({ bestByTheme: {}, bestByFastTheme: {} }));
    const body = AccountCombine.response.parse(await (await get(COMBINE, "u1")).json());
    expect(body.leaderboard).toBeNull();
    expect(body.themes).toEqual([{ code: "kitchen", label: "kitchen" }]);
  });

  it("nothing yet: empty lists", async () => {
    vi.mocked(loadCombineRunHistory).mockResolvedValue([]);
    vi.mocked(loadAccountStats).mockResolvedValue(stats({ bestByTheme: {}, bestByFastTheme: {}, totalRuns: 0 }));
    const body = AccountCombine.response.parse(await (await get(COMBINE, "u1")).json());
    expect(body).toMatchObject({ leaderboard: null, themes: [], runs: [] });
  });
});
