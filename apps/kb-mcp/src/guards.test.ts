import { describe, expect, it } from "vitest";
import { isAllowed } from "./allowlist";
import { isLoopback, loadTarget } from "./config";
import { AdminClient } from "./client";

describe("route allowlist", () => {
  it("allows the read routes", () => {
    expect(isAllowed("GET", "/api/admin/kb/items")).toBe(true);
    expect(isAllowed("GET", "/api/admin/kb/audit/evidence")).toBe(true);
    expect(isAllowed("GET", "/api/admin/links/3b2fa387-868a-5f48-81c2-ecd4f0e37b3b/evidence")).toBe(true);
  });

  it("refuses deletes, play routes and anything unlisted", () => {
    expect(isAllowed("DELETE" as "GET", "/api/admin/items/3b2fa387-868a-5f48-81c2-ecd4f0e37b3b")).toBe(false);
    expect(isAllowed("POST", "/api/admin/items/bulk-delete")).toBe(false);
    expect(isAllowed("POST", "/api/admin/bulk/apply")).toBe(false);
    expect(isAllowed("POST", "/api/admin/combine/daily/regenerate")).toBe(false);
    expect(isAllowed("GET", "/api/admin/export")).toBe(false);
    expect(isAllowed("GET", "/api/admin/kb/items/../../export")).toBe(false);
  });

  it("never reaches a knowledge-base write route: only proposals", () => {
    const id = "3b2fa387-868a-5f48-81c2-ecd4f0e37b3b";
    expect(isAllowed("PATCH", `/api/admin/items/${id}`, { fact: "x" })).toBe(false);
    expect(isAllowed("PATCH", `/api/admin/links/${id}`, { note: "x" })).toBe(false);
    expect(isAllowed("POST", `/api/admin/links/${id}/evidence`, { summary: "x" })).toBe(false);
    expect(isAllowed("POST", "/api/admin/sources", { code: "src:x-1" })).toBe(false);
    expect(isAllowed("PATCH", "/api/admin/combine-themes/everything", { pictogram: null })).toBe(false);

    expect(isAllowed("POST", "/api/admin/kb/batches", { title: "t" })).toBe(true);
    expect(isAllowed("POST", `/api/admin/kb/batches/${id}/proposals`, { op: "item.text", target: id, payload: {}, rationale: "r" })).toBe(true);
    expect(isAllowed("POST", `/api/admin/kb/batches/${id}/proposals`, { op: "item.text", force: true })).toBe(false);
    expect(isAllowed("PATCH", `/api/admin/kb/proposals/${id}`, { rationale: "r" })).toBe(true);
    expect(isAllowed("PATCH", `/api/admin/kb/proposals/${id}`, { status: "applied" })).toBe(false);
    expect(isAllowed("POST", `/api/admin/kb/proposals/${id}/withdraw`)).toBe(true);
    expect(isAllowed("POST", `/api/admin/kb/proposals/${id}/revert`)).toBe(false);
    expect(isAllowed("POST", `/api/admin/kb/batches/${id}/reject`, { proposals: [id], note: "n" })).toBe(false);
    // The impact report is a read (a rolled-back dry run).
    expect(isAllowed("GET", `/api/admin/kb/batches/${id}/impact`)).toBe(true);
    expect(isAllowed("POST", `/api/admin/kb/batches/${id}/impact`, {})).toBe(false);
    // Play routes stay closed: play changes are proposals too.
    expect(isAllowed("POST", "/api/admin/links", { type: "n" })).toBe(false);
    expect(isAllowed("POST", "/api/admin/recipes", { itemId: id })).toBe(false);
    expect(isAllowed("POST", `/api/admin/items/${id}/publish`)).toBe(false);
    expect(isAllowed("POST", "/api/admin/combine-themes/everything/members", { add: [id] })).toBe(false);
  });

  it("approves only against the local stack", () => {
    const id = "3b2fa387-868a-5f48-81c2-ecd4f0e37b3b";
    const body = { proposals: [{ id, revision: 1 }] };
    expect(isAllowed("POST", `/api/admin/kb/batches/${id}/approve`, body, "local")).toBe(true);
    expect(isAllowed("POST", `/api/admin/kb/batches/${id}/approve`, { ...body, impactKey: "abc" }, "local")).toBe(true);
    expect(isAllowed("POST", `/api/admin/kb/batches/${id}/approve`, body, "prod")).toBe(false);
    expect(isAllowed("POST", `/api/admin/kb/batches/${id}/approve`, { ...body, impactKey: "abc" }, "prod")).toBe(false);
  });

  it("the client refuses an unlisted route before sending anything", async () => {
    let sent = 0;
    const client = new AdminClient(
      { name: "local", origin: "http://localhost:3000", devLoginKey: "k", email: "a@b.c" },
      (async () => {
        sent++;
        return new Response("{}");
      }) as typeof fetch,
    );
    await expect(client.request("POST", "/api/admin/bulk/apply", { body: {} })).rejects.toThrow(/allowlist/);
    expect(sent).toBe(0);
  });
});

describe("target", () => {
  it("only takes loopback origins for local", () => {
    expect(isLoopback("http://localhost:3000")).toBe(true);
    expect(isLoopback("http://127.0.0.1:4000")).toBe(true);
    expect(isLoopback("https://madeof.app")).toBe(false);
    expect(isLoopback("http://localhost.evil.test")).toBe(false);
    expect(() => loadTarget({ KB_API_ORIGIN: "https://madeof.app", DEV_LOGIN_KEY: "k", KB_ADMIN_EMAIL: "a@b.c" })).toThrow(/loopback/);
    expect(() => loadTarget({ KB_TARGET: "prod" })).toThrow(/Phase 4/);
  });
});
