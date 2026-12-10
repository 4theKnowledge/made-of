/**
 * Snapshot reloads both ways (T-0553): a process announces iff it follows.
 * The server always follows, so its admin writes announce and Next (which
 * follows when SERVER_ORIGIN is set) rebuilds; a single-process deploy
 * follows nothing and never announces. Postgres is faked: NOTIFY delivers
 * to every LISTEN on the channel, the sender's own included, as it does.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

type Listener = (payload: string) => void;
const pg = vi.hoisted(() => ({
  listeners: [] as { channel: string; fn: (p: string) => void }[],
  notified: [] as { channel: string; payload: string }[],
  failListen: false,
}));

vi.mock("@/db/client", () => ({
  getRawClient: () => ({
    listen: async (channel: string, fn: Listener) => {
      if (pg.failListen) throw new Error("listen failed");
      pg.listeners.push({ channel, fn });
    },
    notify: async (channel: string, payload: string) => {
      pg.notified.push({ channel, payload });
      for (const l of pg.listeners) if (l.channel === channel) l.fn(payload);
    },
  }),
}));

import {
  SNAPSHOT_RELOAD_CHANNEL,
  announceSnapshotReload,
  followSnapshotReloads,
  resetSnapshotSyncForTesting,
} from "./live-sync";

afterEach(() => {
  resetSnapshotSyncForTesting();
  pg.listeners.length = 0;
  pg.notified.length = 0;
  pg.failListen = false;
});

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("snapshot reload sync", () => {
  it("a process that doesn't follow never announces (single-process deploy)", async () => {
    announceSnapshotReload();
    await tick();
    expect(pg.notified).toEqual([]);
  });

  it("a follower announces its own reloads and ignores its own echo", async () => {
    const reload = vi.fn(async () => {});
    await followSnapshotReloads(reload);
    announceSnapshotReload();
    await tick();
    expect(pg.notified).toHaveLength(1);
    expect(pg.notified[0].channel).toBe(SNAPSHOT_RELOAD_CHANNEL);
    expect(reload).not.toHaveBeenCalled();
  });

  it("another process's announcement triggers a reload", async () => {
    const reload = vi.fn(async () => {});
    await followSnapshotReloads(reload);
    pg.listeners[0].fn("some-other-process");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("joining twice listens once", async () => {
    const reload = vi.fn(async () => {});
    await followSnapshotReloads(reload);
    await followSnapshotReloads(reload);
    expect(pg.listeners).toHaveLength(1);
  });

  it("a failed reload is logged, not thrown", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await followSnapshotReloads(async () => {
      throw new Error("db down");
    });
    pg.listeners[0].fn("other");
    await tick();
    expect(err).toHaveBeenCalledWith("[live snapshot] reload after announce failed", expect.any(Error));
    err.mockRestore();
  });

  it("a failed LISTEN rejects but still announces, and can be retried", async () => {
    pg.failListen = true;
    await expect(followSnapshotReloads(async () => {})).rejects.toThrow("listen failed");
    announceSnapshotReload();
    await tick();
    expect(pg.notified).toHaveLength(1);
    pg.failListen = false;
    await followSnapshotReloads(async () => {});
    expect(pg.listeners).toHaveLength(1);
  });
});
