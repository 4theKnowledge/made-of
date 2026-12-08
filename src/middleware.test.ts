/** CSRF Origin check for state-changing API calls (security audit L3). */
import { describe, expect, it } from "vitest";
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
