/** CSRF Origin check for state-changing API calls (security audit L3). */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "./middleware";

function req(method: string, path: string, origin?: string) {
  const headers: Record<string, string> = { host: "madeof.test" };
  if (origin) headers.origin = origin;
  return new NextRequest(`https://madeof.test${path}`, { method, headers });
}

describe("middleware CSRF origin check", () => {
  it("rejects a cross-origin POST to /api", () => {
    const res = middleware(req("POST", "/api/feedback", "https://evil.example"));
    expect(res.status).toBe(403);
  });

  it("rejects an opaque (null) Origin", () => {
    const res = middleware(req("POST", "/api/feedback", "null"));
    expect(res.status).toBe(403);
  });

  it("allows a same-origin POST", () => {
    const res = middleware(req("POST", "/api/feedback", "https://madeof.test"));
    expect(res.status).not.toBe(403);
  });

  it("allows a POST with no Origin (server-to-server)", () => {
    const res = middleware(req("POST", "/api/feedback"));
    expect(res.status).not.toBe(403);
  });

  it("ignores cross-origin GETs and Better Auth routes", () => {
    expect(middleware(req("GET", "/api/search", "https://evil.example")).status).not.toBe(403);
    expect(
      middleware(req("POST", "/api/auth/sign-in/magic-link", "https://evil.example")).status,
    ).not.toBe(403);
  });
});

describe("middleware share links (T-0448)", () => {
  const get = (path: string) =>
    middleware(new NextRequest(`https://madeof.test${path}`, { headers: { host: "madeof.test" } }));

  it("redirects old /combine share links to the share page", () => {
    const res = get("/combine?d=2026-12-09&s=10&m=3&t=14&utm_source=x");
    expect(res.status).toBe(308);
    const to = new URL(res.headers.get("location")!);
    expect(to.pathname).toBe("/combine/s");
    expect(to.search).toBe("?d=2026-12-09&s=10&m=3&t=14");
  });

  it("leaves ordinary /combine visits alone", () => {
    expect(get("/combine?m=daily").status).not.toBe(308);
    expect(get("/combine?t=everyday").status).not.toBe(308);
  });

  describe("in stealth mode", () => {
    const prev = process.env.STEALTH_MODE;
    beforeEach(() => {
      process.env.STEALTH_MODE = "1";
    });
    afterEach(() => {
      if (prev === undefined) delete process.env.STEALTH_MODE;
      else process.env.STEALTH_MODE = prev;
    });

    it("lets the share page and its image through without a session", () => {
      expect(get("/combine/s?d=2026-12-09&s=10").headers.get("location")).toBeNull();
      expect(get("/combine/og?d=2026-12-09&s=10").headers.get("location")).toBeNull();
    });

    it("still gates the game, and remembers where the visitor was going", () => {
      const res = get("/combine?m=daily");
      const to = new URL(res.headers.get("location")!);
      expect(to.pathname).toBe("/sign-in");
      expect(to.searchParams.get("next")).toBe("/combine?m=daily");
    });

    it("does not let a lookalike path through", () => {
      expect(get("/combine/sx").headers.get("location")).toContain("/sign-in");
    });
  });
});

describe("middleware Link share links (T-0474)", () => {
  const get = (path: string) =>
    middleware(new NextRequest(`https://madeof.test${path}`, { headers: { host: "madeof.test" } }));
  const prev = process.env.STEALTH_MODE;
  beforeEach(() => {
    process.env.STEALTH_MODE = "1";
  });
  afterEach(() => {
    if (prev === undefined) delete process.env.STEALTH_MODE;
    else process.env.STEALTH_MODE = prev;
  });

  it("lets the Link share page and image through in the private beta", () => {
    expect(get("/link/s?d=2026-12-10&a=x&b=y&m=3").headers.get("location")).toBeNull();
    expect(get("/link/og?a=x&b=y&m=3").headers.get("location")).toBeNull();
  });

  it("still gates the game itself", () => {
    expect(get("/link").headers.get("location")).toContain("/sign-in");
  });
});

describe("middleware origin lock (T-0530)", () => {
  const keys = ["NODE_ENV", "ORIGIN_LOCK_SECRET", "ORIGIN_LOCK_DISABLED", "STEALTH_MODE"] as const;
  const prev: Record<string, string | undefined> = {};
  const env = process.env as Record<string, string | undefined>;
  beforeEach(() => {
    for (const k of keys) prev[k] = env[k];
    env.NODE_ENV = "production";
    env.ORIGIN_LOCK_SECRET = "lock-secret";
    delete env.ORIGIN_LOCK_DISABLED;
    env.STEALTH_MODE = "1";
  });
  afterEach(() => {
    for (const k of keys) {
      if (prev[k] === undefined) delete env[k];
      else env[k] = prev[k];
    }
  });

  const get = (path: string, lock?: string) =>
    middleware(
      new NextRequest(`https://madeof.test${path}`, {
        headers: { host: "madeof.test", ...(lock ? { "x-origin-lock": lock } : {}) },
      }),
    );

  it("404s a request that skipped Cloudflare before the stealth redirect", () => {
    for (const path of ["/", "/link", "/api/link", "/sign-in"]) {
      const res = get(path);
      expect(res.status).toBe(404);
      expect(res.headers.get("location")).toBeNull();
    }
  });

  it("404s a wrong secret", () => {
    expect(get("/sign-in", "nope").status).toBe(404);
  });

  it("lets Cloudflare's requests through to the stealth gate", () => {
    const res = get("/link", "lock-secret");
    expect(new URL(res.headers.get("location")!).pathname).toBe("/sign-in");
    expect(get("/sign-in", "lock-secret").headers.get("location")).toBeNull();
  });

  it("fails closed with 503 when the secret is unset", () => {
    delete env.ORIGIN_LOCK_SECRET;
    expect(get("/").status).toBe(503);
  });

  it("is off when ORIGIN_LOCK_DISABLED=1", () => {
    env.ORIGIN_LOCK_DISABLED = "1";
    expect(get("/sign-in").status).not.toBe(404);
  });
});
