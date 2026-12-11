import { afterEach, describe, expect, it } from "vitest";
import { isProduction } from "./runtime";

const saved = { NODE_ENV: process.env.NODE_ENV, RAILWAY_ENVIRONMENT_NAME: process.env.RAILWAY_ENVIRONMENT_NAME };
const setEnv = (k: string, v: string | undefined) => {
  if (v === undefined) delete (process.env as Record<string, string | undefined>)[k];
  else (process.env as Record<string, string | undefined>)[k] = v;
};

describe("isProduction (T-0598)", () => {
  afterEach(() => {
    setEnv("NODE_ENV", saved.NODE_ENV);
    setEnv("RAILWAY_ENVIRONMENT_NAME", saved.RAILWAY_ENVIRONMENT_NAME);
  });

  it("is false for a local dev or test process", () => {
    setEnv("NODE_ENV", "development");
    setEnv("RAILWAY_ENVIRONMENT_NAME", undefined);
    expect(isProduction()).toBe(false);
  });

  it("is true when NODE_ENV says production", () => {
    setEnv("NODE_ENV", "production");
    setEnv("RAILWAY_ENVIRONMENT_NAME", undefined);
    expect(isProduction()).toBe(true);
  });

  it("is true on Railway even without NODE_ENV=production", () => {
    setEnv("NODE_ENV", "development");
    setEnv("RAILWAY_ENVIRONMENT_NAME", "production");
    expect(isProduction()).toBe(true);
  });
});
