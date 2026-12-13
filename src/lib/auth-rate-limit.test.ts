import { describe, expect, it } from "vitest";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { AUTH_RATE_LIMIT } from "./auth-rate-limit";

/** A throwaway Better Auth with its limiter forced on, as in production. */
function authWith(rateLimit: object) {
  return betterAuth({
    baseURL: "http://localhost:3000",
    secret: "test-secret-test-secret-test-secret-0123",
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    rateLimit: { enabled: true, ...rateLimit },
    advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
    logger: { disabled: true },
  });
}

/** Statuses of `n` back-to-back get-session calls from one IP. */
async function getSessions(auth: ReturnType<typeof authWith>, n: number) {
  const statuses: number[] = [];
  for (let i = 0; i < n; i++) {
    const res = await auth.handler(
      new Request("http://localhost:3000/api/auth/get-session", { headers: { "cf-connecting-ip": "203.0.113.7" } }),
    );
    statuses.push(res.status);
  }
  return statuses;
}

describe("Better Auth rate limit (T-0714)", () => {
  it("without the exemption, steady get-session calls from one IP hit 429 after 100", async () => {
    const statuses = await getSessions(authWith({}), 120);
    expect(statuses.slice(0, 100).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(100)).toContain(429);
  });

  it("get-session is never rate-limited, however steady the play", async () => {
    const statuses = await getSessions(authWith(AUTH_RATE_LIMIT), 300);
    expect(statuses.every((s) => s === 200)).toBe(true);
  });

  it("sign-in keeps Better Auth's strict limit", async () => {
    const auth = authWith(AUTH_RATE_LIMIT);
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await auth.handler(
        new Request("http://localhost:3000/api/auth/sign-in/email", {
          method: "POST",
          headers: { "cf-connecting-ip": "203.0.113.7", "content-type": "application/json", origin: "http://localhost:3000" },
          body: JSON.stringify({ email: "a@example.com", password: "nope-nope" }),
        }),
      );
      statuses.push(res.status);
    }
    expect(statuses).toContain(429);
  });
});
