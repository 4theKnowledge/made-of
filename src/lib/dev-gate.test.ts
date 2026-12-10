import { afterEach, describe, expect, it, vi } from "vitest";
import { devHooksAllowed, devSeedOverride } from "./dev-gate";

const KEY = "test-dev-key";
const req = (headers: Record<string, string>) => new Request("http://localhost/x", { headers });

describe("dev hooks (T-0500)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("pass only with every gate", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("DEV_LOGIN_KEY", KEY);
    expect(devHooksAllowed(req({ "x-dev-key": KEY }))).toBe(true);
    expect(devHooksAllowed(req({}))).toBe(false);
    expect(devHooksAllowed(req({ "x-dev-key": "wrong-dev-key" }))).toBe(false);
    expect(devHooksAllowed(req({ "x-dev-key": KEY, "x-origin-lock": "1" }))).toBe(false);
  });

  it("are off in production and when no key is configured", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DEV_LOGIN_KEY", KEY);
    expect(devHooksAllowed(req({ "x-dev-key": KEY }))).toBe(false);
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("DEV_LOGIN_KEY", "");
    expect(devHooksAllowed(req({ "x-dev-key": "" }))).toBe(false);
  });

  it("seed override reads a whole number in the seed range", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("DEV_LOGIN_KEY", KEY);
    const seed = (v: string, key = KEY) => devSeedOverride(req({ "x-dev-key": key, "x-dev-seed": v }));
    expect(seed("12345")).toBe(12345);
    expect(seed("12345", "nope")).toBeNull();
    for (const bad of ["0", "-1", "1.5", "abc", "99999999999", ""]) expect(seed(bad)).toBeNull();
    expect(devSeedOverride(req({ "x-dev-key": KEY }))).toBeNull();
  });
});
