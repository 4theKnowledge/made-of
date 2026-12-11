import { afterEach, describe, expect, it, vi } from "vitest";
import { authIpAddressHeaders } from "./auth-ip";
import { clientIpHeader, edge } from "./edge";
import { originLockRejection } from "./request-rules";
import { visitorKey } from "@/api/rate-limit";

const req = (h: Record<string, string>) => ({ headers: new Headers(h) });

afterEach(() => vi.unstubAllEnvs());

describe("EDGE (T-0625)", () => {
  it("defaults to cloudflare and its header", () => {
    expect(edge({})).toBe("cloudflare");
    expect(edge({ EDGE: "nonsense" })).toBe("cloudflare");
    expect(clientIpHeader({})).toBe("cf-connecting-ip");
    expect(authIpAddressHeaders({})).toEqual(["cf-connecting-ip"]);
  });

  it("railway reads X-Real-IP for Better Auth", () => {
    expect(clientIpHeader({ EDGE: "railway" })).toBe("x-real-ip");
    expect(authIpAddressHeaders({ EDGE: "railway" })).toEqual(["x-real-ip"]);
  });

  it("railway ignores a forged CF-Connecting-IP in the rate limit key", () => {
    vi.stubEnv("EDGE", "railway");
    vi.stubEnv("NODE_ENV", "production");
    expect(visitorKey(req({ "cf-connecting-ip": "10.0.0.1", "x-real-ip": "203.0.113.7" }))).toBe("ip:203.0.113.7");
    expect(visitorKey(req({ "cf-connecting-ip": "10.0.0.1", "x-forwarded-for": "10.0.0.2" }))).toBe("ip:unknown");
  });

  it("cloudflare keys on CF-Connecting-IP and ignores X-Real-IP", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(visitorKey(req({ "cf-connecting-ip": "198.51.100.4", "x-real-ip": "10.0.0.9" }))).toBe("ip:198.51.100.4");
  });

  it("never trusts x-forwarded-for in production, only in dev", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(visitorKey(req({ "x-forwarded-for": "10.0.0.2" }))).toBe("ip:unknown");
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "");
    expect(visitorKey(req({ "x-forwarded-for": "10.0.0.2, 10.0.0.3" }))).toBe("ip:10.0.0.2");
  });

  it("origin lock: still 404s under cloudflare, off under railway", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ORIGIN_LOCK_SECRET", "s3cret");
    vi.stubEnv("ORIGIN_LOCK_DISABLED", "");
    expect(originLockRejection(new Headers())).toEqual({ status: 404, body: "Not found" });
    expect(originLockRejection(new Headers({ "x-origin-lock": "s3cret" }))).toBeNull();
    vi.stubEnv("EDGE", "railway");
    expect(originLockRejection(new Headers())).toBeNull();
  });
});
