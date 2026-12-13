import { afterEach, describe, expect, it, vi } from "vitest";
import { isAdminWrite, recordAdminWrite, withAdminAudit } from "./admin-audit";

/** A fake drizzle: records inserts and updates; `fail` makes every call throw. */
const db = vi.hoisted(() => ({
  inserts: [] as unknown[],
  updates: [] as unknown[],
  nextId: 1,
  fail: false,
}));
vi.mock("@/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/db/client")>()),
  getDb: () => {
    if (db.fail) throw new Error("db down");
    return {
      insert: () => ({
        values: (v: unknown) => ({
          returning: async () => {
            db.inserts.push(v);
            return [{ id: db.nextId++ }];
          },
        }),
      }),
      update: () => ({
        set: (v: unknown) => ({
          where: async () => {
            db.updates.push(v);
          },
        }),
      }),
    };
  },
}));

afterEach(() => {
  db.inserts = [];
  db.updates = [];
  db.fail = false;
  vi.restoreAllMocks();
});

const entry = { userId: "u1", method: "patch", path: "/api/admin/items/i1" };
const ctx = (params: Record<string, string>) => ({ params: Promise.resolve(params) }) as never;
/** A route handler as Next and apps/server call it. */
type H = (req: Request, ctx?: unknown) => Promise<Response>;

describe("admin audit (T-0603)", () => {
  it("only writes count", () => {
    expect(["POST", "put", "PATCH", "DELETE"].every(isAdminWrite)).toBe(true);
    expect([undefined, "GET", "head", "OPTIONS"].some(isAdminWrite)).toBe(false);
  });

  it("records the attempt without a body, then the outcome and the target", async () => {
    const req = new Request("http://x/api/admin/items/i1", { method: "PATCH" });
    const mod = withAdminAudit<{ PATCH: H; GET: H; other: number }>({
      PATCH: async (r) => {
        await recordAdminWrite(r, entry);
        return new Response(null, { status: 204 });
      },
      GET: async () => new Response("read"),
      other: 1,
    });
    expect(mod.other).toBe(1);
    expect(await (await mod.GET(req)).text()).toBe("read");
    expect((await mod.PATCH(req, ctx({ id: "i1" }) as never)).status).toBe(204);
    expect(db.inserts).toEqual([{ userId: "u1", method: "PATCH", path: "/api/admin/items/i1", status: null, client: null, tokenId: null }]);
    expect(db.updates).toEqual([{ status: 204, targetId: "i1" }]);
  });

  it("a thrown handler is logged as 500 and rethrown; no params means no target", async () => {
    const req = new Request("http://x/api/admin/snapshot/reload", { method: "POST" });
    const mod = withAdminAudit<{ POST: H }>({
      POST: async (r) => {
        await recordAdminWrite(r, { ...entry, method: "POST" });
        throw new Error("boom");
      },
    });
    await expect(mod.POST(req, undefined as never)).rejects.toThrow("boom");
    expect(db.updates).toEqual([{ status: 500, targetId: null }]);
  });

  it("a refusal with its status is final: nothing to settle", async () => {
    const req = new Request("http://x/api/admin/banners", { method: "POST" });
    const mod = withAdminAudit<{ POST: H }>({
      POST: async (r) => {
        await recordAdminWrite(r, { ...entry, status: 403 });
        return new Response(null, { status: 403 });
      },
    });
    await mod.POST(req, ctx({}));
    expect(db.inserts).toHaveLength(1);
    expect(db.updates).toEqual([]);
  });

  it("an unlogged request settles nothing; a rejected params promise means no target", async () => {
    const mod = withAdminAudit<{ DELETE: H }>({ DELETE: async () => new Response(null, { status: 200 }) });
    await mod.DELETE(new Request("http://x", { method: "DELETE" }), ctx({}));
    expect(db.updates).toEqual([]);

    const req = new Request("http://x/api/admin/kinds/k1", { method: "DELETE" });
    const logged = withAdminAudit<{ DELETE: H }>({
      DELETE: async (r) => {
        await recordAdminWrite(r, entry);
        return new Response(null, { status: 200 });
      },
    });
    await logged.DELETE(req, { params: Promise.reject(new Error("no")) } as never);
    expect(db.updates).toEqual([{ status: 200, targetId: null }]);
  });

  it("a broken database is logged, never fatal", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    db.fail = true;
    const req = new Request("http://x/api/admin/banners", { method: "POST" });
    await expect(recordAdminWrite(req, entry)).resolves.toBeUndefined();
    db.fail = false;
    await recordAdminWrite(req, entry);
    db.fail = true;
    const mod = withAdminAudit<{ POST: H }>({ POST: async () => new Response(null, { status: 201 }) });
    expect((await mod.POST(req, ctx({}))).status).toBe(201);
    expect(err).toHaveBeenCalledTimes(2);
  });
});
