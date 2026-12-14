import { describe, expect, it } from "vitest";
import { adminBearer, hashTokenSecret, newTokenSecret, tokenRouteScope, tokenState, TOKEN_ROUTES } from "./admin-tokens";
import { isAdminTokenRequest } from "./request-rules";

const ID = "0b9f8c1e-2a3d-4e5f-8a7b-1c2d3e4f5a6b";

describe("admin token scope list (T-0690)", () => {
  it("gives reads, audits and filing their scopes", () => {
    expect(tokenRouteScope("GET", "/api/admin/kb/items")).toBe("kb:read");
    expect(tokenRouteScope("get", `/api/admin/kb/batches/${ID}/impact`)).toBe("kb:read");
    expect(tokenRouteScope("GET", "/api/admin/kb/audit/orphans")).toBe("kb:audit");
    expect(tokenRouteScope("POST", `/api/admin/kb/batches/${ID}/proposals`)).toBe("kb:propose");
    expect(tokenRouteScope("PATCH", `/api/admin/kb/proposals/${ID}`)).toBe("kb:propose");
    expect(tokenRouteScope("GET", "/api/admin/kb/tokens/me")).toBe("any");
    // T-0771..T-0773
    expect(tokenRouteScope("GET", "/api/admin/kb/items/lookup")).toBe("kb:read");
    expect(tokenRouteScope("GET", "/api/admin/kb/impact")).toBe("kb:read");
    expect(tokenRouteScope("PATCH", `/api/admin/kb/batches/${ID}`)).toBe("kb:propose");
    expect(tokenRouteScope("POST", `/api/admin/kb/batches/${ID}/close`)).toBe("kb:propose");
  });

  it("refuses deciding, minting and every other admin route", () => {
    for (const [m, p] of [
      ["POST", `/api/admin/kb/batches/${ID}/approve`],
      ["POST", `/api/admin/kb/batches/${ID}/reject`],
      ["POST", `/api/admin/kb/proposals/${ID}/revert`],
      ["POST", "/api/admin/kb/tokens"],
      ["GET", "/api/admin/kb/tokens"],
      ["POST", `/api/admin/kb/tokens/${ID}/revoke`],
      ["POST", "/api/admin/sources"],
      ["PATCH", `/api/admin/items/${ID}`],
      ["DELETE", `/api/admin/kb/proposals/${ID}`],
      ["GET", "/api/admin/feedback"],
      ["GET", "/api/admin/audit"],
      ["GET", "/api/admin/export"],
      ["POST", "/api/admin/step-up"],
      ["GET", "/api/admin/kb/items/extra"],
      ["GET", `/api/admin/kb/batches/${ID}/impact/x`],
    ]) {
      expect(tokenRouteScope(m, p), `${m} ${p}`).toBeNull();
    }
  });

  it("never lists a DELETE or a decision route", () => {
    for (const r of TOKEN_ROUTES) {
      expect(["GET", "POST", "PATCH"]).toContain(r.method);
      expect(r.path.source).not.toMatch(/approve|reject|revert|tokens\$|revoke/);
    }
  });
});

describe("admin token secrets", () => {
  it("are mo_kb_ plus 32 random bytes, stored only as a hash", () => {
    const a = newTokenSecret();
    expect(a).toMatch(/^mo_kb_[A-Za-z0-9_-]{43}$/);
    expect(newTokenSecret()).not.toBe(a);
    expect(hashTokenSecret(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashTokenSecret(a)).not.toContain(a.slice(6));
  });

  it("are read from a Bearer header of the right shape only", () => {
    const s = newTokenSecret();
    expect(adminBearer(new Headers({ authorization: `Bearer ${s}` }))).toBe(s);
    expect(adminBearer(new Headers({ authorization: `bearer ${s}` }))).toBeNull();
    expect(adminBearer(new Headers({ authorization: "Bearer mo_kb_short" }))).toBeNull();
    expect(adminBearer(new Headers({ authorization: `Basic ${s}` }))).toBeNull();
    expect(adminBearer(new Headers())).toBeNull();
  });

  it("know their state", () => {
    const now = new Date("2026-12-13T00:00:00Z");
    expect(tokenState({ revokedAt: null, expiresAt: new Date("2026-12-14T00:00:00Z") }, now)).toBe("active");
    expect(tokenState({ revokedAt: null, expiresAt: now }, now)).toBe("expired");
    expect(tokenState({ revokedAt: now, expiresAt: new Date("2027-01-01T00:00:00Z") }, now)).toBe("revoked");
  });
});

describe("stealth gate bypass for tokens", () => {
  const s = newTokenSecret();
  it("lets a token through on /api/admin/ only", () => {
    expect(isAdminTokenRequest("/api/admin/kb/items", new Headers({ authorization: `Bearer ${s}` }))).toBe(true);
    expect(isAdminTokenRequest("/api/combine/collection", new Headers({ authorization: `Bearer ${s}` }))).toBe(false);
    expect(isAdminTokenRequest("/admin/kb", new Headers({ authorization: `Bearer ${s}` }))).toBe(false);
    expect(isAdminTokenRequest("/api/admin/kb/items", new Headers({ authorization: "Bearer something-else" }))).toBe(false);
    expect(isAdminTokenRequest("/api/admin/kb/items", new Headers())).toBe(false);
  });
});
