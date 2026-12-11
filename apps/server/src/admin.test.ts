/**
 * apps/server: the admin API (T-0553). The hard rule is that entitlements
 * are enforced on the server, so every /api/admin/* route, every method, is
 * checked here: 401 signed out, 403 signed in without the admin role. The
 * database throws if touched, which proves the role check runs before any
 * query. A few routes that need no database run through as an admin too.
 * Sessions are stubbed at src/lib/request-session (x-test-user and
 * x-test-role stand in for a session cookie); test emails are stubbed so
 * nothing reaches Resend. The DB-backed admin bodies run over HTTP in the
 * contract and admin e2e suites.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reloadSnapshot } from "@/graph/live";
import { renderTestEmail, sendTestEmail } from "@/lib/email/test-emails";
import { resetAllLimiters } from "@/api/rate-limit";
import { createApp } from "./app";
import { PROXIED_SOURCES } from "./proxied";
import { ADMIN_ROUTES } from "./routes/admin";
import { methodsOf } from "./routes/mount";

vi.mock("@/lib/request-session", () => {
  const sessionFor = async (h: Headers) => {
    const id = h.get("x-test-user");
    return id ? { user: { id, role: h.get("x-test-role") ?? "user" }, session: {} } : null;
  };
  return {
    getSessionFor: vi.fn(sessionFor),
    sessionUserId: vi.fn(async (h: Headers) => (await sessionFor(h))?.user.id ?? null),
  };
});

/** Any query is a test failure, unless a test swaps in a fake. */
const db = vi.hoisted(() => ({
  impl: null as null | (() => unknown),
}));
vi.mock("@/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/db/client")>()),
  getDb: () => {
    if (db.impl) return db.impl();
    throw new Error("database touched");
  },
}));

vi.mock("@/graph/live", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/graph/live")>()),
  reloadSnapshot: vi.fn(async () => ({ version: 42 })),
}));

vi.mock("@/lib/email/test-emails", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email/test-emails")>()),
  renderTestEmail: vi.fn(async () => ({ subject: "s", html: "<p>h</p>", text: "t" })),
  sendTestEmail: vi.fn(async () => ({ status: "logged" })),
}));

const app = createApp();

afterEach(() => {
  resetAllLimiters();
  vi.clearAllMocks();
  db.impl = null;
});

/** A concrete URL for a route pattern. */
const urlFor = (pattern: string) =>
  pattern
    .replace(":id", "00000000-0000-4000-8000-000000000000")
    .replace(":day", "2026-12-31")
    .replace(":code", "ABCD1234");

function call(method: string, path: string, opts: { user?: string; role?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "cf-connecting-ip": "10.9.0.1" };
  if (opts.user) headers["x-test-user"] = opts.user;
  if (opts.role) headers["x-test-role"] = opts.role;
  let body: string | undefined;
  if (method !== "GET") {
    headers["content-type"] = "application/json";
    body = JSON.stringify(opts.body ?? {});
  }
  return app.request(path, { method, headers, body });
}

/** `METHOD /api/admin/...` for every Next route file (the fallback), from
 *  its `export const { GET, ... } = handlers` line. */
function nextAdminRoutes(): string[] {
  const root = join(__dirname, "../../../src/app/api");
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name === "route.ts") {
        const path = "/api/" + relative(root, dir).split(sep).join("/").replace(/\[(\w+)\]/g, ":$1");
        const m = /export const \{([^}]+)\} = handlers;/.exec(readFileSync(p, "utf8"));
        expect(m, p).not.toBeNull();
        for (const method of m![1].split(",")) out.push(`${method.trim()} ${path}`);
      }
    }
  };
  walk(join(root, "admin"));
  return out.sort();
}

const cases = ADMIN_ROUTES.flatMap(([pattern, mod]) =>
  methodsOf(mod).map((method) => [method, pattern] as const),
);

describe("admin route table", () => {
  it("covers every route file, every method, and is proxied", () => {
    expect(cases.map(([m, p]) => `${m} ${p}`).sort()).toEqual(nextAdminRoutes());
    for (const [pattern] of ADMIN_ROUTES) expect(PROXIED_SOURCES).toContain(pattern);
    expect(PROXIED_SOURCES.filter((s) => s.startsWith("/api/admin/"))).toHaveLength(ADMIN_ROUTES.length);
  });
});

describe.each(cases)("%s %s", (method, pattern) => {
  it("401 signed out", async () => {
    const res = await call(method, urlFor(pattern));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  it("403 for a non-admin", async () => {
    const res = await call(method, urlFor(pattern), { user: "u-player", role: "user" });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "forbidden" });
  });
});

describe("as an admin", () => {
  const admin = { user: "u-admin", role: "admin" };
  // Admin writes try the audit insert first; on the throwing test database
  // that's logged (src/lib/admin-audit.ts) and the write goes on.
  let quiet: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => quiet.mockRestore());

  it("snapshot reload rebuilds this process's snapshot (which announces it)", async () => {
    const res = await call("POST", "/api/admin/snapshot/reload", admin);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ snapshotVersion: 42 });
    expect(reloadSnapshot).toHaveBeenCalledWith();
  });

  it("an app write needs a fresh step-up; the web's doesn't (T-0603)", async () => {
    const res = await app.request("/api/admin/snapshot/reload", {
      method: "POST",
      headers: { "cf-connecting-ip": "10.9.0.1", "x-test-user": "u-admin", "x-test-role": "admin", "x-made-of-client": "app" },
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "step_up_required" });
    expect(reloadSnapshot).not.toHaveBeenCalled();
    expect((await call("POST", "/api/admin/snapshot/reload", admin)).status).toBe(200);
    // The audit insert hit the throwing test database: logged, not fatal.
    expect(quiet).toHaveBeenCalled();
  });

  it("the bulk template downloads with the same headers", async () => {
    const res = await call("GET", "/api/admin/bulk/template", admin);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="made-of-bulk-template.json"');
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toHaveProperty("items");
  });

  it("the pictogram style guide is plain text", async () => {
    const res = await call("GET", "/api/admin/bulk/pictogram-style", admin);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\//);
    expect((await res.text()).length).toBeGreaterThan(100);
  });

  it("test emails: stubbed send, validation, five attempts a minute per admin", async () => {
    // adminContext reads the admin's timezone.
    const chain = { select: () => chain, from: () => chain, where: () => chain, limit: async () => [] };
    db.impl = () => chain;
    const send = (body: unknown) => call("POST", "/api/admin/email-test", { ...admin, body });

    expect((await send({ kind: "nope", to: "a@example.com" })).status).toBe(400);
    expect((await send({ kind: "sign_in_code", to: "not-an-email" })).status).toBe(400);
    const ok = await send({ kind: "sign_in_code", to: "a@example.com" });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true, status: "logged" });
    expect(renderTestEmail).toHaveBeenCalledWith("sign_in_code", { timeZone: null });
    expect(sendTestEmail).toHaveBeenCalledTimes(1);

    // Every attempt spends a token, the two refused above included.
    expect((await send({ kind: "sign_in_code", to: "a@example.com" })).status).toBe(200);
    expect((await send({ kind: "sign_in_code", to: "a@example.com" })).status).toBe(200);
    const res = await send({ kind: "sign_in_code", to: "a@example.com" });
    expect(res.status).toBe(429);
    expect(sendTestEmail).toHaveBeenCalledTimes(3);
    expect(res.headers.get("retry-after")).toBeTruthy();
  });
});
