/**
 * apps/server in process (T-0540): the moved items routes against an
 * in-memory snapshot, the request gates, and the fallback forward to Next.
 * The contract suite covers the same routes over HTTP against a running
 * server (`CONTRACT_BASE_URL=http://localhost:4000`).
 */

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { setLiveSnapshotForTesting, type LiveSnapshot } from "@/graph/live";
import { searchLive } from "@/graph/search";
import { resetAllLimiters } from "@/api/rate-limit";
import { createApp } from "./app";
import { buildFixture } from "./fixture";
import { FORWARDED_HEADER } from "./forward";
import { PROXIED_SOURCES } from "./proxied";

/** Better Auth's session lookup, by session token: "full" is a real account,
 *  "anon" an anonymous one (T-0577), anything else no session. */
vi.mock("@/lib/auth", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/auth")>();
  const getSession = async ({ headers }: { headers: Headers }) => {
    const token = /madeof\.session_token=([^;]+)/.exec(headers.get("cookie") ?? "")?.[1];
    if (token === "full") return { session: { id: "s1" }, user: { id: "u1", isAnonymous: false } };
    if (token === "anon") return { session: { id: "s2" }, user: { id: "u2", isAnonymous: true } };
    return null;
  };
  return { ...real, getAuth: () => ({ api: { getSession } }) };
});

let live: LiveSnapshot;
let ipCounter = 0;
const app = createApp();

/** GET with a fresh CF-Connecting-IP so rate-limit buckets don't collide. */
function get(path: string, headers: Record<string, string> = {}) {
  ipCounter += 1;
  return app.request(path, { headers: { "cf-connecting-ip": `10.1.0.${ipCounter}`, ...headers } });
}

beforeAll(() => {
  live = buildFixture();
  setLiveSnapshotForTesting(live);
});
afterAll(() => setLiveSnapshotForTesting(null));
afterEach(() => resetAllLimiters());

/** Run with some env vars set, restoring them after. */
async function withEnv(vars: Record<string, string | undefined>, fn: () => Promise<void>) {
  const prev = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  const env = process.env as Record<string, string | undefined>;
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  try {
    await fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete env[k];
      else env[k] = v;
    }
  }
}

describe("routes Next proxies here", () => {
  it("serves every proxied source", () => {
    const served = new Set(
      app.routes.filter((r) => r.method !== "ALL").map((r) => r.path),
    );
    // Next's `:path*` catch-all is Hono's `*` (routes/auth.ts).
    for (const source of PROXIED_SOURCES) {
      expect(served, source).toContain(source.replace(/:\w+\*$/, "*"));
    }
  });
});

describe("items group", () => {
  it("search: same hits as the shared search, short queries empty", async () => {
    const res = await get("/api/search?q=water");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ratelimit-remaining")).toBe("29");
    expect(await res.json()).toEqual({ results: searchLive(live, "water") });
    expect(await (await get("/api/search?q=w")).json()).toEqual({ results: [] });
    expect(await (await get("/api/search")).json()).toEqual({ results: [] });
  });

  it("item neighbourhood: codes only, CDN cache header, 404s", async () => {
    const code = live.itemCodes.toCode("water")!;
    const res = await get(`/api/items/${code}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=120");
    const body = (await res.json()) as { code: string; up: { item: string }[] };
    expect(body.code).toBe(code);
    for (const e of body.up) expect(e.item).toMatch(/^[0-9a-hjkmnp-tv-z]{8}$/);
    expect((await get("/api/items/WATER")).status).toBe(404);
    expect(await (await get("/api/items/aaaaaaaa")).json()).toEqual({ error: "not_found" });
  });

  it("item neighbourhood: 60 a minute, then 429 with retry-after", async () => {
    const code = live.itemCodes.toCode("water")!;
    const headers = { "cf-connecting-ip": "10.2.0.1" };
    for (let i = 0; i < 60; i++) expect((await get(`/api/items/${code}`, headers)).status).toBe(200);
    const res = await get(`/api/items/${code}`, headers);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await res.json()).toMatchObject({ error: "rate_limited" });
  });

  it("everything: 402 without the entitlement, codes with it", async () => {
    const code = live.itemCodes.toCode("water")!;
    expect((await get(`/api/items/${code}/everything`)).status).toBe(402);
    const res = await get(`/api/items/${code}/everything`, { "x-dev-entitlement": "family" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: string[] };
    expect(body.items.length).toBeGreaterThan(0);
    expect((await get("/api/items/aaaaaaaa/everything", { "x-dev-entitlement": "family" })).status).toBe(404);
  });

  it("explore view: the focus item, 404 for unknown", async () => {
    const code = live.itemCodes.toCode("water")!;
    const res = await get(`/api/view/${code}`);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { item: { code: string } }).item.code).toBe(code);
    expect((await get("/api/view/aaaaaaaa")).status).toBe(404);
    expect((await get("/api/view/nope")).status).toBe(404);
  });

  it("pictograms: item and kind, decoded names, versioned etags", async () => {
    const withPicto = [...live.snapshot.nodes.values()].find((n) => n.pictogram && n.name.includes(" "));
    if (withPicto) {
      const res = await get(`/api/pictograms/item/${encodeURIComponent(withPicto.name)}`);
      expect(await res.json()).toEqual({ svg: withPicto.pictogram });
      expect(res.headers.get("etag")).toBe(`"v7-${withPicto.name}"`);
    }
    expect(await (await get("/api/pictograms/item/no%20such%20thing")).json()).toEqual({ svg: null });
    const kind = await get("/api/pictograms/kind/mineral");
    expect(await kind.json()).toEqual({ svg: "<path d='M0 0'/>" });
    expect(kind.headers.get("etag")).toBe('"v7-kind-mineral"');
    expect(kind.headers.get("cache-control")).toBe("public, max-age=60, stale-while-revalidate=86400");
  });

  it("health, security headers, JSON 404 for anything else", async () => {
    const res = await get("/api/health");
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    const missing = await get("/api/link/today");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "not_found" });
  });
});

describe("gates (parity with src/middleware.ts)", () => {
  it("origin lock: production needs the Cloudflare header, health is exempt", async () => {
    await withEnv({ NODE_ENV: "production", ORIGIN_LOCK_SECRET: "s3cret", ORIGIN_LOCK_DISABLED: undefined }, async () => {
      expect((await get("/api/search?q=water")).status).toBe(404);
      expect((await get("/api/search?q=water", { "x-origin-lock": "wrong" })).status).toBe(404);
      expect((await get("/api/search?q=water", { "x-origin-lock": "s3cret" })).status).toBe(200);
      expect((await get("/api/health")).status).toBe(200);
    });
  });

  it("origin lock: fails closed without a secret, kill switch opens it", async () => {
    await withEnv({ NODE_ENV: "production", ORIGIN_LOCK_SECRET: undefined, ORIGIN_LOCK_DISABLED: undefined }, async () => {
      expect((await get("/api/search?q=water")).status).toBe(503);
    });
    await withEnv({ NODE_ENV: "production", ORIGIN_LOCK_SECRET: undefined, ORIGIN_LOCK_DISABLED: "1" }, async () => {
      expect((await get("/api/search?q=water")).status).toBe(200);
    });
  });

  it("CSRF: cross-origin writes to /api are refused, same-origin and no-Origin pass the gate", async () => {
    const post = (origin?: string) =>
      app.request("http://madeof.test/api/not-served", {
        method: "POST",
        headers: { host: "madeof.test", ...(origin ? { origin } : {}) },
      });
    expect((await post("https://evil.example")).status).toBe(403);
    expect((await post("null")).status).toBe(403);
    // Not served here (and no NEXT_ORIGIN), so past the gate it's a 404.
    expect((await post("https://madeof.test")).status).toBe(404);
    expect((await post()).status).toBe(404);
  });

  it("stealth mode: only a full session opens the API; the allowlist stays open", async () => {
    await withEnv({ STEALTH_MODE: "1" }, async () => {
      // The API answers 401 JSON, never a redirect to the sign-in page (T-0595).
      const res = await get("/api/search?q=water");
      expect(res.status).toBe(401);
      expect(res.headers.get("location")).toBeNull();
      expect(await res.json()).toEqual({ error: "sign_in_required" });
      const signedIn = await get("/api/search?q=water", { cookie: "madeof.session_token=full" });
      expect(signedIn.status).toBe(200);
      // A cookie alone isn't enough: a forged token, or an anonymous
      // account (anyone can make one, T-0577), still goes to sign-in.
      for (const token of ["forged", "anon"]) {
        const r = await get("/api/search?q=water", { cookie: `madeof.session_token=${token}` });
        expect(r.status, token).toBe(401);
      }
      expect((await get("/api/health")).status).toBe(200);
    });
  });
});

describe("fallback forward to Next", () => {
  let next: Server;
  let origin: string;
  let seen: { url?: string; headers?: Record<string, string | string[] | undefined>; body?: string } = {};

  beforeAll(async () => {
    next = createServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        seen = { url: req.url, headers: req.headers, body };
        res.setHeader("set-cookie", ["a=1; Path=/", "b=2; Path=/"]);
        res.setHeader("content-type", "application/json");
        res.statusCode = req.url?.startsWith("/gone") ? 410 : 200;
        res.end(JSON.stringify({ from: "next" }));
      });
    });
    await new Promise<void>((r) => next.listen(0, "127.0.0.1", r));
    origin = `http://127.0.0.1:${(next.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => next.close(() => r())));

  it("forwards unserved paths with method, query, body, client IP and every Set-Cookie", async () => {
    const fwd = createApp({ nextOrigin: origin });
    const res = await fwd.request("http://localhost:4000/api/not-served?x=1", {
      method: "POST",
      headers: { "cf-connecting-ip": "10.3.0.1", "content-type": "application/json" },
      body: JSON.stringify({ hi: true }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ from: "next" });
    expect(res.headers.getSetCookie()).toEqual(["a=1; Path=/", "b=2; Path=/"]);
    expect(seen.url).toBe("/api/not-served?x=1");
    expect(seen.body).toBe('{"hi":true}');
    expect(seen.headers?.["cf-connecting-ip"]).toBe("10.3.0.1");
    expect(seen.headers?.[FORWARDED_HEADER]).toBe("1");
    expect(seen.headers?.["x-forwarded-host"]).toBe("localhost:4000");
    expect((await fwd.request("/gone")).status).toBe(410);
  });

  it("serves its own routes without forwarding, and never bounces a request back", async () => {
    const fwd = createApp({ nextOrigin: origin });
    seen = {};
    expect((await fwd.request("/api/search?q=water")).status).toBe(200);
    expect(seen.url).toBeUndefined();
    const looped = await fwd.request("/api/link/today", { headers: { [FORWARDED_HEADER]: "1" } });
    expect(looped.status).toBe(404);
    expect(seen.url).toBeUndefined();
  });
});
