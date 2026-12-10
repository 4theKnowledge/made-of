/**
 * Reading the guest cookie from a request's own headers (T-0567), as
 * apps/server does: the signed value round-trips; forged, unsigned or
 * absent ones read as no guest.
 */

import { beforeAll, describe, expect, it } from "vitest";
import { ANON_COOKIE_NAME, parseAnonCookie, readAnonIdFrom, signAnonId } from "./anon-cookie";

const ID = "4f9a2c1e-8b7d-4e6f-9a0b-1c2d3e4f5a6b";

beforeAll(() => {
  process.env.COMBINE_SIGNING_SECRET = "test-combine-signing-secret-1234567890";
});

const headers = (cookie?: string) => new Headers(cookie ? { cookie } : {});

describe("readAnonIdFrom", () => {
  it("keeps the last value when the cookie appears twice, as Next does", () => {
    const good = `${ID}.${signAnonId(ID)}`;
    expect(readAnonIdFrom(headers(`${ANON_COOKIE_NAME}=forged; ${ANON_COOKIE_NAME}=${encodeURIComponent(good)}`))).toBe(ID);
    expect(readAnonIdFrom(headers(`${ANON_COOKIE_NAME}=${encodeURIComponent(good)}; ${ANON_COOKIE_NAME}=forged`))).toBeNull();
  });

  it("finds the signed id among other cookies, URI-encoded or not", () => {
    const value = `${ID}.${signAnonId(ID)}`;
    expect(readAnonIdFrom(headers(`a=1; ${ANON_COOKIE_NAME}=${value}; b=2`))).toBe(ID);
    expect(readAnonIdFrom(headers(`${ANON_COOKIE_NAME}=${encodeURIComponent(value)}`))).toBe(ID);
  });

  it("no cookie, a forged or unsigned value, or a malformed escape: null", () => {
    expect(readAnonIdFrom(headers())).toBeNull();
    expect(readAnonIdFrom(headers("other=1; broken"))).toBeNull();
    expect(readAnonIdFrom(headers(`${ANON_COOKIE_NAME}=${ID}.forged`))).toBeNull();
    expect(readAnonIdFrom(headers(`${ANON_COOKIE_NAME}=${ID}`))).toBeNull();
    expect(readAnonIdFrom(headers(`${ANON_COOKIE_NAME}=%E0%A4%A`))).toBeNull();
    expect(parseAnonCookie(`not-a-uuid.${signAnonId("not-a-uuid")}`)).toBeNull();
  });

  it("refuses to sign without a real secret", () => {
    const prev = process.env.COMBINE_SIGNING_SECRET;
    process.env.COMBINE_SIGNING_SECRET = "short";
    try {
      expect(() => signAnonId(ID)).toThrow(/COMBINE_SIGNING_SECRET/);
      expect(parseAnonCookie(`${ID}.abc`)).toBeNull();
    } finally {
      process.env.COMBINE_SIGNING_SECRET = prev;
    }
  });
});
