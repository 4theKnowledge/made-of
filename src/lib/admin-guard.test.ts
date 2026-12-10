import { afterEach, describe, expect, it, vi } from "vitest";
import { auditDb, InvariantViolation, type GraphAudit } from "@/data/invariants";
import { getSessionFor } from "./request-session";
import {
  adminSessionFor,
  assertInvariants,
  invariantResponse,
  isAdminFor,
  isInvariantViolation,
  requireAdminFor,
} from "./admin-guard";

vi.mock("./request-session", () => ({ getSessionFor: vi.fn() }));
vi.mock("@/data/invariants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/data/invariants")>()),
  auditDb: vi.fn(),
}));

const session = (role?: string) => ({ user: { id: "u1", role }, session: {} }) as never;
const req = { headers: new Headers({ cookie: "madeof.session_token=x" }) };

afterEach(() => vi.clearAllMocks());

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

describe("graph invariants", () => {
  const dirty: GraphAudit = { orphans: [{ id: "i1", name: "Thing", tier: "M", kind: "material" }], deadEndRaws: [] };

  it("a clean audit passes; a dirty one throws InvariantViolation", async () => {
    vi.mocked(auditDb).mockResolvedValueOnce({ orphans: [], deadEndRaws: [] });
    await expect(assertInvariants({} as never)).resolves.toBeUndefined();
    vi.mocked(auditDb).mockResolvedValueOnce(dirty);
    const err = await assertInvariants({} as never).catch((e: unknown) => e);
    expect(isInvariantViolation(err)).toBe(true);
    expect(isInvariantViolation(new Error("x"))).toBe(false);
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
