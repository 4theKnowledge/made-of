/** CSRF Origin check for state-changing API calls (security audit L3). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, type NextResponse } from "next/server";
import { middleware } from "./middleware";

/** middleware, for the paths that answer synchronously: only the stealth
 *  gate with a session cookie returns a promise (it asks get-session). */
const mw = (r: NextRequest) => middleware(r) as NextResponse;

function req(method: string, path: string, origin?: string) {
  const headers: Record<string, string> = { host: "madeof.test" };
  if (origin) headers.origin = origin;
  return new NextRequest(`https://madeof.test${path}`, { method, headers });
}

describe("middleware CSRF origin check", () => {
  it("rejects a cross-origin POST to /api", () => {
    const res = mw(req("POST", "/api/feedback", "https://evil.example"));
    expect(res.status).toBe(403);
  });

  it("rejects an opaque (null) Origin", () => {
    const res = mw(req("POST", "/api/feedback", "null"));
    expect(res.status).toBe(403);
  });

  it("allows a same-origin POST", () => {
    const res = mw(req("POST", "/api/feedback", "https://madeof.test"));
    expect(res.status).not.toBe(403);
  });

  it("allows a POST with no Origin (server-to-server)", () => {
    const res = mw(req("POST", "/api/feedback"));
    expect(res.status).not.toBe(403);
  });

  it("ignores cross-origin GETs and Better Auth routes", () => {
    expect(mw(req("GET", "/api/search", "https://evil.example")).status).not.toBe(403);
    expect(
      mw(req("POST", "/api/auth/sign-in/magic-link", "https://evil.example")).status,
    ).not.toBe(403);
  });
});

describe("middleware share links (T-0448)", () => {
  const get = (path: string) =>
    mw(new NextRequest(`https://madeof.test${path}`, { headers: { host: "madeof.test" } }));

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

    it("answers the API with a JSON 401, not a redirect to the sign-in page (T-0595)", async () => {
      const res = get("/api/leaderboard") as Response;
      expect(res.status).toBe(401);
      expect(res.headers.get("location")).toBeNull();
      expect(await res.json()).toEqual({ error: "sign_in_required" });
    });

    it("does not let a lookalike path through", () => {
      expect(get("/combine/sx").headers.get("location")).toContain("/sign-in");
    });

    // T-0577: a cookie isn't enough. Better Auth's get-session decides, and
    // only a full account counts: anyone can make an anonymous one.
    describe("with a session cookie", () => {
      const withCookie = (path: string) =>
        mw(
          new NextRequest(`https://madeof.test${path}`, {
            headers: { host: "madeof.test", cookie: "madeof.session_token=tok", "cf-connecting-ip": "10.2.0.1" },
          }),
        );
      const answer = (body: unknown, status = 200) =>
        vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(body), { status }));
      afterEach(() => vi.restoreAllMocks());

      it("lets a full account through, asking get-session with the visitor's cookie", async () => {
        const f = answer({ session: { id: "s" }, user: { id: "u", isAnonymous: false } });
        const res = await withCookie("/combine");
        expect(res.headers.get("location")).toBeNull();
        const [url, init] = f.mock.calls[0];
        expect(String(url)).toMatch(/\/api\/auth\/get-session$/);
        const h = new Headers((init as RequestInit).headers);
        expect(h.get("cookie")).toBe("madeof.session_token=tok");
        expect(h.get("cf-connecting-ip")).toBe("10.2.0.1");
      });

      it("sends an anonymous account, a dead session, or a failed lookup to sign-in", async () => {
        answer({ session: { id: "s" }, user: { id: "u", isAnonymous: true } });
        expect((await withCookie("/combine")).headers.get("location")).toContain("/sign-in");
        answer(null);
        expect((await withCookie("/link")).headers.get("location")).toContain("/sign-in");
        answer({}, 500);
        expect((await withCookie("/link")).headers.get("location")).toContain("/sign-in");
        vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("down"));
        expect((await withCookie("/link")).headers.get("location")).toContain("/sign-in");
      });

      it("never asks for the allowlist", async () => {
        const f = answer(null);
        expect((await withCookie("/sign-in")).headers.get("location")).toBeNull();
        expect(f).not.toHaveBeenCalled();
      });
    });
  });
});

describe("middleware Link share links (T-0474)", () => {
  const get = (path: string) =>
    mw(new NextRequest(`https://madeof.test${path}`, { headers: { host: "madeof.test" } }));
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
    mw(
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

describe("middleware item preview in stealth mode (T-0592)", () => {
  const prev = process.env.STEALTH_MODE;
  beforeEach(() => {
    process.env.STEALTH_MODE = "1";
  });
  afterEach(() => {
    if (prev === undefined) delete process.env.STEALTH_MODE;
    else process.env.STEALTH_MODE = prev;
    vi.restoreAllMocks();
  });

  const get = (path: string, init: { method?: string; cookie?: string } = {}) =>
    middleware(
      new NextRequest(`https://madeof.test${path}`, {
        method: init.method ?? "GET",
        headers: { host: "madeof.test", ...(init.cookie ? { cookie: init.cookie } : {}) },
      }),
    );
  const rewrittenTo = (res: NextResponse) => res.headers.get("x-middleware-rewrite");
  const session = (body: unknown) =>
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(body)));

  it("rewrites a signed-out item page to the preview stub, keeping the URL", async () => {
    const res = await get("/i/water?utm_source=x");
    expect(res.headers.get("location")).toBeNull();
    expect(new URL(rewrittenTo(res)!).pathname).toBe("/i/water/preview");
    expect(new URL(rewrittenTo(res)!).search).toBe("");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(new URL(rewrittenTo(await get("/i/water", { method: "HEAD" }))!).pathname).toBe(
      "/i/water/preview",
    );
  });

  it("rewrites an anonymous account to the stub too", async () => {
    session({ session: { id: "s" }, user: { id: "u", isAnonymous: true } });
    const res = await get("/i/water", { cookie: "madeof.session_token=tok" });
    expect(new URL(rewrittenTo(res)!).pathname).toBe("/i/water/preview");
  });

  it("gives a signed-in visitor the real page", async () => {
    session({ session: { id: "s" }, user: { id: "u", isAnonymous: false } });
    const res = await get("/i/water", { cookie: "madeof.session_token=tok" });
    expect(rewrittenTo(res)).toBeNull();
    expect(res.headers.get("location")).toBeNull();
  });

  it("lets the item's preview image through without a session", async () => {
    const res = await get("/i/water/opengraph-image");
    expect(res.headers.get("location")).toBeNull();
    expect(rewrittenTo(res)).toBeNull();
  });

  it("still sends everything else to sign-in, the stub route itself included", async () => {
    for (const path of ["/explore/water", "/i/water/preview", "/i/water/other", "/link"]) {
      const res = await get(path);
      expect(new URL(res.headers.get("location")!).pathname, path).toBe("/sign-in");
      expect(rewrittenTo(res), path).toBeNull();
    }
    const post = await get("/i/water", { method: "POST" });
    expect(new URL(post.headers.get("location")!).pathname).toBe("/sign-in");
  });

  it("changes nothing with stealth off", async () => {
    delete process.env.STEALTH_MODE;
    for (const path of ["/i/water", "/i/water/opengraph-image", "/i/water/preview"]) {
      const res = await get(path);
      expect(res.headers.get("location"), path).toBeNull();
      expect(rewrittenTo(res), path).toBeNull();
    }
  });
});
