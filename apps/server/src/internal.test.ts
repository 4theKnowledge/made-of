/**
 * apps/server: the cron endpoints (T-0553). The Railway cron services curl
 * these on the public URL, so the secret gate, statuses and bodies must be
 * Next's exactly. The jobs are stubbed: no schedule writes, no reminder
 * emails (Resend is never reached).
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { setLiveSnapshotForTesting } from "@/graph/live";
import { topUpActiveDaily } from "@/combine/daily-schedule-db";
import { runDailyReminders } from "@/lib/notifications/daily-reminder";
import { runAnonCleanup } from "@/lib/anon-cleanup";
import { createApp } from "./app";
import { buildFixture } from "./fixture";
import { PROXIED_SOURCES } from "./proxied";
import { INTERNAL_ROUTES } from "./routes/internal";

vi.mock("@/combine/daily-schedule-db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/combine/daily-schedule-db")>()),
  topUpActiveDaily: vi.fn(),
}));
vi.mock("@/lib/notifications/daily-reminder", () => ({ runDailyReminders: vi.fn() }));
vi.mock("@/lib/anon-cleanup", () => ({ runAnonCleanup: vi.fn() }));

const app = createApp();
const SECRET = "cron-test-secret";
const EXTEND = "/api/internal/combine-dailies/extend";
const REMIND = "/api/internal/notifications/daily-reminder";
const CLEANUP = "/api/internal/accounts/anon-cleanup";

function post(path: string, secret?: string) {
  const headers: Record<string, string> = { "cf-connecting-ip": "10.8.0.1" };
  if (secret !== undefined) headers["x-cron-secret"] = secret;
  return app.request(path, { method: "POST", headers });
}

const prevSecret = process.env.CRON_SECRET;
beforeAll(() => {
  setLiveSnapshotForTesting(buildFixture());
  process.env.CRON_SECRET = SECRET;
});
afterAll(() => {
  setLiveSnapshotForTesting(null);
  if (prevSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = prevSecret;
});
afterEach(() => {
  vi.clearAllMocks();
  process.env.CRON_SECRET = SECRET;
});

it("every cron path is served and proxied", () => {
  expect(INTERNAL_ROUTES.map(([p]) => p)).toEqual([CLEANUP, EXTEND, REMIND]);
  for (const p of [CLEANUP, EXTEND, REMIND]) expect(PROXIED_SOURCES).toContain(p);
});

describe.each([CLEANUP, EXTEND, REMIND])("%s secret gate", (path) => {
  it("500 when CRON_SECRET is unset, rather than opening up", async () => {
    delete process.env.CRON_SECRET;
    const res = await post(path, "");
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ error: "cron_secret_unset" });
  });

  it("401 without the secret or with a wrong one", async () => {
    for (const s of [undefined, "", "wrong", `${SECRET}x`]) {
      const res = await post(path, s);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
    expect(topUpActiveDaily).not.toHaveBeenCalled();
    expect(runDailyReminders).not.toHaveBeenCalled();
    expect(runAnonCleanup).not.toHaveBeenCalled();
  });

  it("GET is not served", async () => {
    expect((await app.request(path, { headers: { "x-cron-secret": SECRET } })).status).toBe(404);
  });
});

describe(EXTEND, () => {
  it("tops up the active daily", async () => {
    vi.mocked(topUpActiveDaily).mockResolvedValue({
      themeCode: "everyday",
      written: ["2026-12-11", "2026-12-12"],
      failed: [{ day: "2026-12-13", reason: "unsolvable" }],
      difficultyFresh: true,
    } as never);
    const res = await post(EXTEND, SECRET);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      themeCode: "everyday",
      written: 2,
      failed: [{ day: "2026-12-13", reason: "unsolvable" }],
      difficultyFresh: true,
    });
    expect(topUpActiveDaily).toHaveBeenCalledTimes(1);
  });

  it("no active daily writes nothing", async () => {
    vi.mocked(topUpActiveDaily).mockResolvedValue(null);
    expect(await (await post(EXTEND, SECRET)).json()).toEqual({
      ok: true,
      themeCode: null,
      written: 0,
      failed: [],
    });
  });

  it("a failed build is a 500 with the reason", async () => {
    vi.mocked(topUpActiveDaily).mockRejectedValue(new Error("boom"));
    const res = await post(EXTEND, SECRET);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "schedule_failed", message: "boom" });
    vi.mocked(topUpActiveDaily).mockRejectedValue("bare");
    expect(await (await post(EXTEND, SECRET)).json()).toEqual({ error: "schedule_failed", message: "bare" });
  });
});

describe(REMIND, () => {
  it("sends due reminders; ?dryRun=1 only reports", async () => {
    vi.mocked(runDailyReminders).mockResolvedValue({ sent: 3 } as never);
    const res = await post(REMIND, SECRET);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, sent: 3 });
    expect(runDailyReminders).toHaveBeenLastCalledWith({ dryRun: false });
    await post(`${REMIND}?dryRun=1`, SECRET);
    expect(runDailyReminders).toHaveBeenLastCalledWith({ dryRun: true });
  });

  it("a failed run is a 500 with the reason", async () => {
    vi.mocked(runDailyReminders).mockRejectedValue(new Error("resend down"));
    const res = await post(REMIND, SECRET);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "reminder_failed", message: "resend down" });
    vi.mocked(runDailyReminders).mockRejectedValue("bare");
    expect(await (await post(REMIND, SECRET)).json()).toEqual({ error: "reminder_failed", message: "bare" });
  });
});

describe(CLEANUP, () => {
  it("runs the clean-up; ?dryRun=1 forces a dry run", async () => {
    vi.mocked(runAnonCleanup).mockResolvedValue({ mode: "dry_run", candidates: 2, sample: ["a", "b"] } as never);
    const res = await post(CLEANUP, SECRET);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, mode: "dry_run", candidates: 2, sample: ["a", "b"] });
    expect(runAnonCleanup).toHaveBeenLastCalledWith({ dryRun: false });
    await post(`${CLEANUP}?dryRun=1`, SECRET);
    expect(runAnonCleanup).toHaveBeenLastCalledWith({ dryRun: true });
  });

  it("a failed run is a 500 with the reason", async () => {
    vi.mocked(runAnonCleanup).mockRejectedValue(new Error("db down"));
    const res = await post(CLEANUP, SECRET);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "cleanup_failed", message: "db down" });
    vi.mocked(runAnonCleanup).mockRejectedValue("bare");
    expect(await (await post(CLEANUP, SECRET)).json()).toEqual({ error: "cleanup_failed", message: "bare" });
  });
});
