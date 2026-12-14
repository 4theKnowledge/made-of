/**
 * Concurrent starts share one live bundle build and one pin (T-0782).
 * After a big approval the first starts on the new snapshot each built the
 * whole bundle, and every "try again" from a timed-out app added another
 * build on the same core.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadBundle, loadFixtures } from "./run-fixtures/format";

const fixture = loadFixtures().find((f) => f.start.mode === "endless")!;

const h = vi.hoisted(() => ({
  snapshot: { id: 1 } as object,
  builds: 0,
  inserts: 0,
  fail: false,
  bundle: null as unknown,
}));

vi.mock("@/graph/live", () => ({ getLiveSnapshot: async () => h.snapshot }));
vi.mock("../server-engine", () => ({
  bundleForRun: async () => {
    h.builds++;
    await new Promise((r) => setTimeout(r, 20));
    if (h.fail) throw new Error("build failed");
    return h.bundle;
  },
}));
vi.mock("@/db/client", () => ({
  schema: { combineBundles: {} },
  getDb: () => ({
    insert: () => ({
      values: () => ({
        onConflictDoNothing: async () => {
          h.inserts++;
        },
      }),
    }),
  }),
}));

const { cachedBundle, pinLiveBundle } = await import("../bundle-pin");

beforeEach(() => {
  h.snapshot = { id: Math.random() };
  h.builds = 0;
  h.inserts = 0;
  h.fail = false;
  h.bundle = loadBundle(fixture.bundle);
});

describe("live bundle builds in flight (T-0782)", () => {
  it("builds once for concurrent callers on the same snapshot", async () => {
    const all = await Promise.all(Array.from({ length: 5 }, () => cachedBundle("endless", "everything", null)));
    expect(h.builds).toBe(1);
    expect(new Set(all).size).toBe(1);
  });

  it("pins once for concurrent starts, and they all get the same key", async () => {
    const all = await Promise.all(Array.from({ length: 5 }, () => pinLiveBundle("endless", "everything", null)));
    expect(h.builds).toBe(1);
    expect(h.inserts).toBe(1);
    expect(new Set(all.map((r) => r.key)).size).toBe(1);
  });

  it("builds again on a new snapshot", async () => {
    await cachedBundle("endless", "everything", null);
    h.snapshot = { id: "next" };
    await cachedBundle("endless", "everything", null);
    expect(h.builds).toBe(2);
  });

  it("forgets a failed build, so the next start retries", async () => {
    h.fail = true;
    const tries = await Promise.allSettled([cachedBundle("endless", "everything", null), cachedBundle("endless", "everything", null)]);
    expect(tries.every((t) => t.status === "rejected")).toBe(true);
    expect(h.builds).toBe(1);
    h.fail = false;
    await expect(cachedBundle("endless", "everything", null)).resolves.toBeTruthy();
    expect(h.builds).toBe(2);
  });
});
