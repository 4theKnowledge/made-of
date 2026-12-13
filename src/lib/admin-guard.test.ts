import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { auditDb, InvariantViolation, type GraphAudit } from "@/data/invariants";
import { getSessionFor } from "./request-session";
import { recordAdminWrite } from "./admin-audit";
import { findActiveToken, touchToken } from "./admin-tokens";
import { resetAllLimiters } from "@/api/rate-limit";
import {
  adminSessionFor,
  adminTokenOf,
  assertInvariants,
  invariantResponse,
  isAdminFor,
  isInvariantViolation,
  requireAdminFor,
  STEP_UP_WINDOW_MS,
  ADMIN_SESSION_WINDOW_MS,
} from "./admin-guard";

vi.mock("./request-session", () => ({ getSessionFor: vi.fn() }));
vi.mock("./admin-audit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./admin-audit")>()),
  recordAdminWrite: vi.fn(async () => {}),
}));
/** The step-up lookup's result rows; null means the database must not be touched. */
const stepUps = vi.hoisted(() => ({ rows: null as null | unknown[], where: [] as unknown[] }));
vi.mock("@/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/db/client")>()),
  getDb: () => {
    if (!stepUps.rows) throw new Error("database touched");
    const chain = {
      select: () => chain,
      from: () => chain,
      where: (w: unknown) => (stepUps.where.push(w), chain),
      limit: async () => stepUps.rows,
    };
    return chain;
  },
}));
vi.mock("./admin-tokens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./admin-tokens")>()),
  findActiveToken: vi.fn(),
  touchToken: vi.fn(async () => {}),
}));
vi.mock("@/data/invariants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/data/invariants")>()),
  auditDb: vi.fn(),
}));

const session = (role?: string) => ({ user: { id: "u1", role }, session: {} }) as never;
const req = { headers: new Headers({ cookie: "madeof.session_token=x" }) };

afterEach(() => {
  vi.clearAllMocks();
  stepUps.rows = null;
  stepUps.where = [];
});

describe("admin gate from request headers", () => {
  it("401 signed out", async () => {
    vi.mocked(getSessionFor).mockResolvedValue(null);
    const res = (await requireAdminFor(req))!;
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
    expect(await isAdminFor(req.headers)).toBe(false);
  });

  it("403 for a signed-in non-admin, with or without a role", async () => {
    for (const role of ["user", undefined]) {
      vi.mocked(getSessionFor).mockResolvedValue(session(role));
      const res = (await requireAdminFor(req))!;
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "forbidden" });
      expect(await isAdminFor(req.headers)).toBe(false);
    }
  });

  it("an admin passes, with the session", async () => {
    vi.mocked(getSessionFor).mockResolvedValue(session("admin"));
    expect(await requireAdminFor(req)).toBeNull();
    expect(await isAdminFor(req.headers)).toBe(true);
    const out = await adminSessionFor(req.headers);
    expect(out.denied).toBeNull();
    expect(out.session?.user.id).toBe("u1");
    expect(getSessionFor).toHaveBeenCalledWith(req.headers);
  });
});

describe("the App Review account is never staff (T-0609)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("403 even with the admin role, while the review login is on", async () => {
    vi.stubEnv("REVIEW_LOGIN_EMAIL", "Review@Example.com");
    vi.stubEnv("REVIEW_LOGIN_CODE", "123456");
    vi.mocked(getSessionFor).mockResolvedValue({ user: { id: "u2", role: "admin", email: "review@example.com" }, session: {} } as never);
    const res = (await requireAdminFor(req))!;
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "forbidden" });
    expect(await isAdminFor(req.headers)).toBe(false);
  });

  it("other admins still pass while it's on", async () => {
    vi.stubEnv("REVIEW_LOGIN_EMAIL", "review@example.com");
    vi.stubEnv("REVIEW_LOGIN_CODE", "123456");
    vi.mocked(getSessionFor).mockResolvedValue({ user: { id: "u1", role: "admin", email: "staff@example.com" }, session: {} } as never);
    expect(await requireAdminFor(req)).toBeNull();
  });
});

describe("admin writes: audit and step-up (T-0603)", () => {
  const admin = { user: { id: "u1", role: "admin" }, session: { id: "s1" } } as never;
  const write = (path: string, headers: Record<string, string> = {}, method = "POST") => ({
    method,
    url: `http://localhost${path}`,
    headers: new Headers({ cookie: "madeof.session_token=x", ...headers }),
  });
  const app = { "x-made-of-client": "app" };

  it("the window is five minutes", () => {
    expect(STEP_UP_WINDOW_MS).toBe(300_000);
  });

  it("a web write passes without a step-up and is logged before the handler", async () => {
    vi.mocked(getSessionFor).mockResolvedValue(admin);
    const req = write("/api/admin/banners");
    expect(await requireAdminFor(req)).toBeNull();
    expect(recordAdminWrite).toHaveBeenCalledWith(req, { userId: "u1", method: "POST", path: "/api/admin/banners", client: null });
  });

  it("web reads are neither logged nor stepped up", async () => {
    vi.mocked(getSessionFor).mockResolvedValue(admin);
    for (const method of ["GET", "HEAD"]) expect(await requireAdminFor(write("/api/admin/banners", {}, method))).toBeNull();
    expect(await adminSessionFor(new Headers())).toMatchObject({ denied: null });
    expect(recordAdminWrite).not.toHaveBeenCalled();
  });

  it("app reads need a step-up in the last 15 minutes, the short admin session (T-0607); never logged", async () => {
    expect(ADMIN_SESSION_WINDOW_MS).toBe(900_000);
    vi.mocked(getSessionFor).mockResolvedValue(admin);
    stepUps.rows = [];
    const res = (await requireAdminFor(write("/api/admin/banners", app, "GET")))!;
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "step_up_required" });
    expect((await adminSessionFor(new Headers(app))).denied?.status).toBe(403);
    stepUps.rows = [{ at: new Date() }];
    for (const method of ["GET", "HEAD"]) expect(await requireAdminFor(write("/api/admin/banners", app, method))).toBeNull();
    expect(recordAdminWrite).not.toHaveBeenCalled();
  });

  it("an app write without a fresh step-up: 403 step_up_required, logged as refused", async () => {
    vi.mocked(getSessionFor).mockResolvedValue(admin);
    stepUps.rows = [];
    const req = write("/api/admin/banners/b1", app, "PATCH");
    const res = (await requireAdminFor(req))!;
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "step_up_required" });
    expect(recordAdminWrite).toHaveBeenCalledWith(req, {
      userId: "u1",
      method: "PATCH",
      path: "/api/admin/banners/b1",
      client: "app",
      status: 403,
    });
    expect(stepUps.where).toHaveLength(1);
  });

  it("an app write with a fresh step-up passes", async () => {
    vi.mocked(getSessionFor).mockResolvedValue(admin);
    stepUps.rows = [{ at: new Date() }];
    const req = write("/api/admin/banners", app);
    expect(await requireAdminFor(req)).toBeNull();
    expect(recordAdminWrite).toHaveBeenCalledWith(req, { userId: "u1", method: "POST", path: "/api/admin/banners", client: "app" });
  });

  it("no session id: never stepped up, without a query", async () => {
    vi.mocked(getSessionFor).mockResolvedValue({ user: { id: "u1", role: "admin" }, session: {} } as never);
    const res = (await requireAdminFor(write("/api/admin/banners", app)))!;
    expect(res.status).toBe(403);
  });

  it("the step-up call itself needs no step-up", async () => {
    vi.mocked(getSessionFor).mockResolvedValue(admin);
    expect(await requireAdminFor(write("/api/admin/step-up", app))).toBeNull();
    expect(recordAdminWrite).toHaveBeenCalledTimes(1);
  });

  it("non-admins are refused before anything is logged", async () => {
    vi.mocked(getSessionFor).mockResolvedValue(session("user"));
    expect((await requireAdminFor(write("/api/admin/banners", app)))!.status).toBe(403);
    vi.mocked(getSessionFor).mockResolvedValue(null);
    expect((await requireAdminFor(write("/api/admin/banners", app)))!.status).toBe(401);
    expect(recordAdminWrite).not.toHaveBeenCalled();
  });
});

describe("admin API tokens (T-0690)", () => {
  const SECRET = "mo_kb_" + "t".repeat(43);
  const ID = "3b2fa387-868a-5f48-81c2-ecd4f0e37b3b";
  const at = (method: string, path: string, extra: Record<string, string> = {}) => ({
    method,
    url: `https://madeof.app${path}`,
    headers: new Headers({ authorization: `Bearer ${SECRET}`, "x-made-of-client": "kb-mcp", ...extra }),
  });
  const found = (scopes: string[], user: Record<string, unknown> = { id: "u1", role: "admin", email: "staff@example.com" }) =>
    vi.mocked(findActiveToken).mockResolvedValue({
      token: { id: "t1", label: "desk", scopes, expiresAt: new Date("2027-01-01T00:00:00Z") },
      user,
    } as never);

  beforeEach(() => resetAllLimiters());
  afterEach(() => vi.unstubAllEnvs());

  it("a read token reads, judged by the token alone, never a cookie", async () => {
    found(["kb:read"]);
    const r = at("GET", "/api/admin/kb/items", { cookie: "madeof.session_token=x" });
    const out = await adminSessionFor(r);
    expect(out.denied).toBeNull();
    expect(getSessionFor).not.toHaveBeenCalled();
    expect(adminTokenOf(out.session)).toMatchObject({ id: "t1", scopes: ["kb:read"] });
    expect(out.session!.user.id).toBe("u1");
    expect(touchToken).toHaveBeenCalledWith("t1", null);
    expect(recordAdminWrite).not.toHaveBeenCalled();
  });

  it("a signed-in admin's session carries no token", async () => {
    vi.mocked(getSessionFor).mockResolvedValue(session("admin"));
    expect(adminTokenOf((await adminSessionFor(req)).session)).toBeNull();
  });

  it("a write is logged with the token", async () => {
    found(["kb:propose"]);
    const r = at("POST", "/api/admin/kb/batches");
    expect((await adminSessionFor(r)).denied).toBeNull();
    expect(recordAdminWrite).toHaveBeenCalledWith(r, {
      userId: "u1",
      method: "POST",
      path: "/api/admin/kb/batches",
      client: "kb-mcp",
      tokenId: "t1",
    });
  });

  it("refuses routes off the scope list, and scopes the token lacks", async () => {
    found(["kb:read", "kb:audit", "kb:propose"]);
    for (const [m, p] of [
      ["POST", `/api/admin/kb/batches/${ID}/approve`],
      ["POST", "/api/admin/kb/tokens"],
      ["PATCH", `/api/admin/items/${ID}`],
    ]) {
      const res = (await adminSessionFor(at(m, p))).denied!;
      expect(res.status, `${m} ${p}`).toBe(403);
      expect(await res.json()).toEqual({ error: "token_scope" });
    }
    found(["kb:read"]);
    expect((await adminSessionFor(at("GET", "/api/admin/kb/audit/orphans"))).denied!.status).toBe(403);
    expect(recordAdminWrite).not.toHaveBeenCalled();
  });

  it("refuses a bare-headers check: the route can't be judged", async () => {
    found(["kb:read"]);
    const res = (await adminSessionFor(at("GET", "/api/admin/kb/items").headers)).denied!;
    expect(res.status).toBe(403);
    expect(findActiveToken).not.toHaveBeenCalled();
  });

  it("401 for an unknown, revoked or expired token, and for a malformed one", async () => {
    vi.mocked(findActiveToken).mockResolvedValue(null);
    const res = (await adminSessionFor(at("GET", "/api/admin/kb/items"))).denied!;
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "invalid_token" });
    const bad = { method: "GET", url: "https://madeof.app/api/admin/kb/items", headers: new Headers({ authorization: "Bearer mo_kb_short" }) };
    expect((await adminSessionFor(bad)).denied!.status).toBe(401);
    expect(getSessionFor).not.toHaveBeenCalled();
  });

  it("403 when the owner is no longer an admin, or is the review account", async () => {
    found(["kb:read"], { id: "u1", role: "user", email: "staff@example.com" });
    expect((await adminSessionFor(at("GET", "/api/admin/kb/items"))).denied!.status).toBe(403);
    vi.stubEnv("REVIEW_LOGIN_EMAIL", "review@example.com");
    vi.stubEnv("REVIEW_LOGIN_CODE", "123456");
    found(["kb:read"], { id: "u2", role: "admin", email: "review@example.com" });
    expect((await adminSessionFor(at("GET", "/api/admin/kb/items"))).denied!.status).toBe(403);
  });

  it("rate limits per token, the impact dry run more tightly", async () => {
    found(["kb:read"]);
    const path = `/api/admin/kb/batches/${ID}/impact`;
    for (let i = 0; i < 6; i++) expect((await adminSessionFor(at("GET", path))).denied).toBeNull();
    const res = (await adminSessionFor(at("GET", path))).denied!;
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toMatch(/^\d+$/);
    // Plain reads still have room.
    expect((await adminSessionFor(at("GET", "/api/admin/kb/items"))).denied).toBeNull();
  });
});

describe("graph invariants", () => {
  // auditDb is mocked; the committed-graph read only needs a handle.
  beforeEach(() => {
    stepUps.rows = [];
  });
  const dirty: GraphAudit = { orphans: [{ id: "i1", name: "Thing", tier: "M", kind: "material" }], deadEndRaws: [] };

  it("a clean audit passes; a dirty one throws InvariantViolation", async () => {
    vi.mocked(auditDb).mockResolvedValueOnce({ orphans: [], deadEndRaws: [] });
    await expect(assertInvariants({} as never)).resolves.toBeUndefined();
    vi.mocked(auditDb).mockResolvedValueOnce(dirty).mockResolvedValueOnce({ orphans: [], deadEndRaws: [] });
    const err = await assertInvariants({} as never).catch((e: unknown) => e);
    expect(isInvariantViolation(err)).toBe(true);
    expect(isInvariantViolation(new Error("x"))).toBe(false);
  });

  it("only problems the write introduced count (T-0606)", async () => {
    const other = { id: "i2", name: "Other", tier: "M", kind: "material" };
    // Already orphaned before the write: let through.
    vi.mocked(auditDb).mockResolvedValueOnce(dirty).mockResolvedValueOnce(dirty);
    await expect(assertInvariants({} as never)).resolves.toBeUndefined();
    // A new orphan next to the old one: refused, naming only the new one.
    vi.mocked(auditDb)
      .mockResolvedValueOnce({ orphans: [...dirty.orphans, other], deadEndRaws: [] })
      .mockResolvedValueOnce(dirty);
    const err = await assertInvariants({} as never).catch((e: unknown) => e);
    expect(isInvariantViolation(err)).toBe(true);
    expect((err as InvariantViolation).audit).toEqual({ orphans: [other], deadEndRaws: [] });
  });

  it("422 with the offender list", async () => {
    const res = invariantResponse(dirty);
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: string; message: string; audit: GraphAudit };
    expect(body.error).toBe("invariant_violation");
    expect(body.message).toBe(new InvariantViolation(dirty).message);
    expect(body.audit).toEqual(dirty);
  });
});
