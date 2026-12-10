import { afterEach, describe, expect, it, vi } from "vitest";
import { reloadSnapshot } from "@/graph/live";
import { followSnapshotReloads } from "@/graph/live-sync";
import { registerNode } from "./instrumentation-node";

vi.mock("@/graph/live", () => ({
  reloadSnapshot: vi.fn(async () => ({ version: 3, snapshot: { nodes: new Map([["a", {}]]) } })),
}));
vi.mock("@/graph/live-sync", () => ({ followSnapshotReloads: vi.fn(async () => {}) }));

afterEach(() => vi.clearAllMocks());

describe("Next start-up: following the server's snapshot reloads (T-0553)", () => {
  it("does nothing on a single-process deploy or during next build", async () => {
    await registerNode({} as NodeJS.ProcessEnv);
    await registerNode({ SERVER_ORIGIN: "http://server:4000", NEXT_PHASE: "phase-production-build" } as never);
    expect(followSnapshotReloads).not.toHaveBeenCalled();
  });

  it("follows when SERVER_ORIGIN is set, reloading without re-announcing", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await registerNode({ SERVER_ORIGIN: "http://server:4000" } as never);
    expect(followSnapshotReloads).toHaveBeenCalledTimes(1);
    const reload = vi.mocked(followSnapshotReloads).mock.calls[0][0];
    await reload();
    expect(reloadSnapshot).toHaveBeenCalledWith({ announce: false });
    expect(log).toHaveBeenCalledWith("[next] snapshot reloaded on announce (v3, 1 items)");
    log.mockRestore();
  });

  it("a failed LISTEN is logged; boot carries on", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(followSnapshotReloads).mockRejectedValueOnce(new Error("no db"));
    await expect(registerNode({ SERVER_ORIGIN: "http://server:4000" } as never)).resolves.toBeUndefined();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});
