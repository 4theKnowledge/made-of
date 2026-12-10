import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { ApiError, ContractError, apiClient, type FetchLike } from "./client";
import { routes } from "./routes";

const CODE = "abcdefgh";

/** A fake fetch that records calls and answers with `reply`. */
function fakeFetch(reply: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return reply(url, init);
  };
  return { fetch: vi.fn(f), calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const searchBody = {
  results: [{ code: CODE, name: "rock", slug: "rock", tier: "N", kind: "mineral", symbol: null }],
};

describe("apiClient: requests", () => {
  it("builds the URL from the route key, params and query", async () => {
    const f = fakeFetch(() => json({}));
    const api = apiClient("https://api.example/", { fetch: f.fetch });
    await api.call("GET /api/links/[code]/evidence", { params: { code: "a b/c" } });
    await api.call("GET /api/search", { query: { q: "rock & roll" } });
    await api.call("GET /api/link", { query: { day: undefined } });
    expect(f.calls.map((c) => c.url)).toEqual([
      "https://api.example/api/links/a%20b%2Fc/evidence",
      "https://api.example/api/search?q=rock+%26+roll",
      "https://api.example/api/link",
    ]);
    expect(f.calls[0].init.method).toBe("GET");
    expect(f.calls[0].init.body).toBeUndefined();
    expect(api.url("GET /api/path", { query: { from: CODE, to: CODE } })).toBe(
      `https://api.example/api/path?from=${CODE}&to=${CODE}`,
    );
  });

  it("sends JSON bodies with the method, and merges auth and per-call headers", async () => {
    const f = fakeFetch(() => json({ ok: true }));
    const api = apiClient("", {
      fetch: f.fetch,
      headers: async () => ({ cookie: "madeof.session=s", "x-cookie": "madeof.session=s" }),
    });
    await api.call("POST /api/link/freeplay/start", {
      body: { start: CODE, goal: CODE },
      headers: { "cf-connecting-ip": "10.0.0.1" },
    });
    const { url, init } = f.calls[0];
    expect(url).toBe("/api/link/freeplay/start");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ start: CODE, goal: CODE });
    expect(init.headers).toEqual({
      accept: "application/json",
      cookie: "madeof.session=s",
      "x-cookie": "madeof.session=s",
      "cf-connecting-ip": "10.0.0.1",
      "content-type": "application/json",
    });
  });

  it("repeats array query values and drops nulls", async () => {
    const f = fakeFetch(() => json({}));
    // Cast: no contract route takes an array today; the encoder still should.
    const api = apiClient("", { fetch: f.fetch }) as unknown as {
      call(k: string, a: unknown): Promise<unknown>;
    };
    await api.call("GET /api/search", { query: { q: ["a", "b"], x: null } });
    expect(f.calls[0].url).toBe("/api/search?q=a&q=b");
  });

  it("throws on a missing path param", async () => {
    const api = apiClient("", { fetch: fakeFetch(() => json({})).fetch });
    // @ts-expect-error params are required for a [code] route
    await expect(api.call("GET /api/items/[code]")).rejects.toThrow(/missing path param "code"/);
  });

  it("falls back to the global fetch", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ ok: true }));
    await expect(apiClient("http://x").call("GET /api/health")).resolves.toEqual({ ok: true });
    expect(spy).toHaveBeenCalledWith("http://x/api/health", expect.objectContaining({ method: "GET" }));
    spy.mockRestore();
  });
});

describe("apiClient: responses", () => {
  it("returns the typed JSON body", async () => {
    const api = apiClient("", { fetch: fakeFetch(() => json(searchBody)).fetch });
    const body = await api.call("GET /api/search", { query: { q: "rock" } });
    expectTypeOf(body.results[0].tier).toEqualTypeOf<"F" | "N" | "M" | "C" | "P" | "S">();
    expect(body).toEqual(searchBody);
  });

  it("returns the raw Response for a non-JSON 2xx", async () => {
    // Every contract route is JSON today; a route without a response schema
    // (an image) would come back as the Response. Without the route map the
    // content type decides; with it, the map does.
    const svg = () => new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } });
    const plain = apiClient("", { fetch: fakeFetch(svg).fetch });
    const res = (await plain.call("GET /api/health")) as unknown as Response;
    expect(await res.text()).toBe("<svg/>");
    const mapped = apiClient(
      "",
      { fetch: fakeFetch(() => json({ x: 1 })).fetch },
      { validate: { routes: { "GET /api/health": { auth: "none" } } } },
    );
    expect(await mapped.call("GET /api/health")).toBeInstanceOf(Response);
  });

  it("an empty 2xx body is null", async () => {
    const empty = () => new Response(null, { status: 200, headers: { "content-type": "application/json" } });
    const api = apiClient("", { fetch: fakeFetch(empty).fetch });
    expect(await api.call("GET /api/health")).toBeNull();
  });

  it("throws ApiError with the status and the server's message", async () => {
    const api = apiClient("", { fetch: fakeFetch(() => json({ error: "rate_limited" }, 429)).fetch });
    const err = await api.call("GET /api/search", { query: { q: "x" } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 429, route: "GET /api/search", url: "/api/search?q=x" });
    expect((err as ApiError).serverMessage).toBe("rate_limited");
    expect((err as ApiError).message).toBe("GET /api/search: HTTP 429");
  });

  it("a non-JSON error body is kept as text, with no server message", async () => {
    const api = apiClient("", { fetch: fakeFetch(() => new Response("Not found", { status: 404 })).fetch });
    const err = (await api.call("GET /api/health").catch((e: unknown) => e)) as ApiError;
    expect(err.body).toBe("Not found");
    expect(err.serverMessage).toBeNull();
  });
});

describe("apiClient: validation", () => {
  it("parses with the route's schema when given the route map", async () => {
    const api = apiClient("", { fetch: fakeFetch(() => json(searchBody)).fetch }, { validate: { routes } });
    expect(await api.call("GET /api/search", { query: { q: "rock" } })).toEqual(searchBody);
  });

  it("throws ContractError on a mismatch by default", async () => {
    const leaky = { results: [{ ...searchBody.results[0], answer: "secret" }] };
    const api = apiClient("", { fetch: fakeFetch(() => json(leaky)).fetch }, { validate: { routes } });
    const err = await api.call("GET /api/search", { query: { q: "rock" } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ContractError);
    expect((err as ContractError).message).toMatch(/^GET \/api\/search broke its contract: results\.0/);
    expect((err as ContractError).body).toEqual(leaky);
  });

  it("warns and returns the body as sent when onInvalid is warn", async () => {
    const warn = vi.fn();
    const api = apiClient(
      "",
      { fetch: fakeFetch(() => json({ ok: false })).fetch },
      { validate: { routes, onInvalid: "warn", warn } },
    );
    expect(await api.call("GET /api/health")).toEqual({ ok: false });
    expect(warn).toHaveBeenCalledWith("[contract] GET /api/health does not match @made-of/contract", expect.any(Array));
  });

  it("warn defaults to console.warn", async () => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const api = apiClient(
      "",
      { fetch: fakeFetch(() => json({ ok: 1 })).fetch },
      { validate: { routes, onInvalid: "warn" } },
    );
    await api.call("GET /api/health");
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
  });

  it("routes missing from a partial map aren't checked", async () => {
    const api = apiClient(
      "",
      { fetch: fakeFetch(() => json({ anything: true })).fetch },
      { validate: { routes: {} } },
    );
    expect(await api.call("GET /api/health")).toEqual({ anything: true });
  });
});

describe("apiClient: types", () => {
  it("requires what the route needs and nothing it doesn't", () => {
    const api = apiClient("", { fetch: fakeFetch(() => json({})).fetch });
    // Type-level only; the calls are never awaited.
    const check = () => {
      void api.call("GET /api/health");
      // @ts-expect-error a required query
      void api.call("GET /api/path");
      // @ts-expect-error a wrong query value type
      void api.call("GET /api/search", { query: { q: 1 } });
      // @ts-expect-error no such route
      void api.call("GET /api/nope");
      // @ts-expect-error a body field the schema doesn't have
      void api.call("POST /api/link/freeplay/start", { body: { start: CODE } });
      void api.call("GET /api/combine/runs/[id]/move", { params: { id: "r1" } });
    };
    expectTypeOf(check).toBeFunction();
  });
});
