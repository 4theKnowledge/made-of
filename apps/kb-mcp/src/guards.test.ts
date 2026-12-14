import { describe, expect, it } from "vitest";
import { isAllowed } from "./allowlist";
import { isLoopback, loadTarget } from "./config";
import { AdminClient } from "./client";
import { chmodSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { scopedServer, TOOL_SCOPES } from "./scopes";
import { deleteToken, loadToken, saveToken, tokenPath } from "./token-store";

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
    // An empty revise refreshes a stale proposal (U5).
    expect(isAllowed("PATCH", `/api/admin/kb/proposals/${id}`, {})).toBe(true);
    // Batches: edit, close, depend on another (U2, U3).
    expect(isAllowed("POST", "/api/admin/kb/batches", { title: "t", dependsOn: [id] })).toBe(true);
    expect(isAllowed("PATCH", `/api/admin/kb/batches/${id}`, { summary: "s" })).toBe(true);
    expect(isAllowed("PATCH", `/api/admin/kb/batches/${id}`, {})).toBe(false);
    expect(isAllowed("PATCH", `/api/admin/kb/batches/${id}`, { closedAt: null })).toBe(false);
    expect(isAllowed("POST", `/api/admin/kb/batches/${id}/close`)).toBe(true);
    expect(isAllowed("POST", `/api/admin/kb/batches/${id}/close`, { force: true })).toBe(false);
    expect(isAllowed("GET", "/api/admin/kb/items/lookup")).toBe(true);
    expect(isAllowed("GET", "/api/admin/kb/impact")).toBe(true);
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
  });

  it("prod is always madeof.app, with a stored token", () => {
    const tok = "mo_kb_" + "a".repeat(43);
    expect(loadTarget({ KB_TARGET: "prod" }, () => tok)).toEqual({ name: "prod", origin: "https://madeof.app", token: tok });
    expect(() => loadTarget({ KB_TARGET: "prod" }, () => null)).toThrow(/kb-mcp-login/);
    expect(() => loadTarget({ KB_TARGET: "prod", KB_API_ORIGIN: "https://evil.test" }, () => tok)).toThrow(/always https:\/\/madeof.app/);
    expect(() => loadTarget({ KB_TARGET: "staging" })).toThrow(/targets/);
  });
});

describe("production client (T-0690)", () => {
  const tok = "mo_kb_" + "b".repeat(43);
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const fake = (status = 200) =>
    (async (url: URL | string, init?: RequestInit) => {
      calls.push({ url: String(url), headers: init?.headers as Record<string, string> });
      return new Response(JSON.stringify({ ok: true }), { status });
    }) as typeof fetch;

  it("sends the token as a bearer to madeof.app, never a cookie or dev login", async () => {
    calls.length = 0;
    const api = new AdminClient({ name: "prod", origin: "https://madeof.app", token: tok }, fake());
    await api.request("GET", "/api/admin/kb/items", { query: { q: "water" } });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://madeof.app/api/admin/kb/items?q=water");
    expect(calls[0].headers.authorization).toBe(`Bearer ${tok}`);
    expect(calls[0].headers.cookie).toBeUndefined();
    expect(calls[0].headers["x-made-of-client"]).toBe("kb-mcp");
  });

  it("never approves, and says what to do when the token is refused", async () => {
    calls.length = 0;
    const id = "3b2fa387-868a-5f48-81c2-ecd4f0e37b3b";
    const api = new AdminClient({ name: "prod", origin: "https://madeof.app", token: tok }, fake(401));
    await expect(api.request("POST", `/api/admin/kb/batches/${id}/approve`, { body: { proposals: [{ id, revision: 1 }] } })).rejects.toThrow(/allowlist/);
    expect(calls).toHaveLength(0);
    await expect(api.request("GET", "/api/admin/kb/items")).rejects.toThrow(/kb-mcp-login/);
    expect(calls).toHaveLength(1);
  });
});

describe("tool scopes", () => {
  it("covers every tool, and production registers only what the token allows", () => {
    const registered: string[] = [];
    const server = { registerTool: (name: string) => registered.push(name), other: 1 } as unknown as McpServer;
    const read = scopedServer(server, (s) => s === "kb:read");
    for (const name of Object.keys(TOOL_SCOPES)) read.registerTool(name, {} as never, (() => {}) as never);
    expect(registered).toContain("kb_item_search");
    expect(registered).toContain("kb_batch_impact");
    expect(registered.some((n) => n.startsWith("kb_propose_") || n === "kb_batch_new" || n === "kb_audit")).toBe(false);
    expect(registered).not.toContain("kb_proposal_approve");
    expect(() => read.registerTool("kb_unknown", {} as never, (() => {}) as never)).toThrow(/no scope/);
    expect((read as unknown as { other: number }).other).toBe(1);
  });
});

describe("token store", () => {
  it("saves mode 600, refuses a readable file, and deletes", () => {
    const dir = mkdtempSync(join(tmpdir(), "kb-mcp-"));
    const path = join(dir, "made-of", "kb-mcp", "prod.token");
    const tok = "mo_kb_" + "c".repeat(43);
    expect(loadToken(path)).toBeNull();
    expect(() => saveToken("not-a-token", path)).toThrow(/mo_kb_/);
    saveToken(tok, path);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(loadToken(path)).toBe(tok);
    chmodSync(path, 0o644);
    expect(() => loadToken(path)).toThrow(/readable by other users/);
    expect(deleteToken(path)).toBe(true);
    expect(loadToken(path)).toBeNull();
    rmSync(dir, { recursive: true });
  });

  it("lives outside the repo, under the config directory", () => {
    expect(tokenPath({ HOME: "/home/x" })).toBe("/home/x/.config/made-of/kb-mcp/prod.token");
    expect(tokenPath({ XDG_CONFIG_HOME: "/cfg", HOME: "/home/x" })).toBe("/cfg/made-of/kb-mcp/prod.token");
  });
});
