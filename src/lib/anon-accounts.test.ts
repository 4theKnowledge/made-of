import { afterEach, describe, expect, it, vi } from "vitest";
import { anonAccountsEnabled, isAnonymousUser } from "./anon-accounts";

// Building Better Auth only constructs a lazy Postgres pool; nothing connects.
process.env.DATABASE_URL ??= "postgres://unused:unused@127.0.0.1:1/unused";

const saved = process.env.ANON_ACCOUNTS_ENABLED;
afterEach(() => {
  if (saved === undefined) delete process.env.ANON_ACCOUNTS_ENABLED;
  else process.env.ANON_ACCOUNTS_ENABLED = saved;
  vi.resetModules();
});

async function freshAuth() {
  vi.resetModules();
  const { getAuth } = await import("./auth");
  return getAuth();
}

describe("ANON_ACCOUNTS_ENABLED (T-0577)", () => {
  it("is off unless exactly 1", () => {
    for (const v of [undefined, "", "0", "true", "yes"]) {
      if (v === undefined) delete process.env.ANON_ACCOUNTS_ENABLED;
      else process.env.ANON_ACCOUNTS_ENABLED = v;
      expect(anonAccountsEnabled()).toBe(false);
    }
    process.env.ANON_ACCOUNTS_ENABLED = "1";
    expect(anonAccountsEnabled()).toBe(true);
  });

  it("off: Better Auth has no anonymous sign-in (today's behaviour)", async () => {
    delete process.env.ANON_ACCOUNTS_ENABLED;
    const auth = await freshAuth();
    expect("signInAnonymous" in auth.api).toBe(false);
    // Email codes and the Expo plugin don't depend on the flag.
    expect("sendVerificationOTP" in auth.api).toBe(true);
    expect("signInEmailOTP" in auth.api).toBe(true);
    expect("signInMagicLink" in auth.api).toBe(true);
  });

  it("on: the anonymous plugin is there", async () => {
    process.env.ANON_ACCOUNTS_ENABLED = "1";
    const auth = await freshAuth();
    expect("signInAnonymous" in auth.api).toBe(true);
  });
});

describe("isAnonymousUser", () => {
  it("is true only for the plugin's flag", () => {
    expect(isAnonymousUser({ isAnonymous: true })).toBe(true);
    expect(isAnonymousUser({ isAnonymous: false })).toBe(false);
    expect(isAnonymousUser({})).toBe(false);
    expect(isAnonymousUser(null)).toBe(false);
    expect(isAnonymousUser(undefined)).toBe(false);
    expect(isAnonymousUser({ isAnonymous: "true" })).toBe(false);
  });
});
