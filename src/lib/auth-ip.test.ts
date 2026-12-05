import { describe, expect, it } from "vitest";
import type { BetterAuthOptions } from "better-auth";
import { getIP } from "@better-auth/core/utils/ip";
import { AUTH_IP_ADDRESS_HEADERS } from "./auth-ip";

const options = {
  advanced: { ipAddress: { ipAddressHeaders: AUTH_IP_ADDRESS_HEADERS } },
} as BetterAuthOptions;

describe("Better Auth client IP", () => {
  it("resolves the client IP from CF-Connecting-IP", () => {
    const headers = new Headers({ "cf-connecting-ip": "203.0.113.7" });
    expect(getIP(headers, options)).toBe("203.0.113.7");
  });

  it("keys distinct clients separately behind a proxy chain", () => {
    // Prod shape: XFF is a multi-hop chain Better Auth won't trust, so
    // without the CF header every client would share one bucket.
    const a = new Headers({
      "cf-connecting-ip": "203.0.113.7",
      "x-forwarded-for": "203.0.113.7, 172.70.1.1, 10.0.0.2",
    });
    const b = new Headers({
      "cf-connecting-ip": "198.51.100.9",
      "x-forwarded-for": "198.51.100.9, 172.70.1.1, 10.0.0.2",
    });
    expect(getIP(a, options)).toBe("203.0.113.7");
    expect(getIP(b, options)).toBe("198.51.100.9");
  });

  it("ignores a spoofed X-Forwarded-For", () => {
    const headers = new Headers({
      "cf-connecting-ip": "203.0.113.7",
      "x-forwarded-for": "1.2.3.4",
    });
    expect(getIP(headers, options)).toBe("203.0.113.7");
  });
});
