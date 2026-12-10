/**
 * The app's version gate (T-0578) compares the server's ENGINE_VERSION with
 * the one the app was built for (apps/app/src/lib/engine-version.ts) and
 * pulls an EAS Update when they differ. Bump both in the same commit: an
 * engine bump ships an EAS Update in the same release.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ENGINE_VERSION } from "@/combine/engine";

describe("APP_ENGINE_VERSION", () => {
  it("matches the server's ENGINE_VERSION", () => {
    const src = readFileSync(join(__dirname, "../../../apps/app/src/lib/engine-version.ts"), "utf8");
    const m = src.match(/export const APP_ENGINE_VERSION = (\d+);/);
    expect(m, "APP_ENGINE_VERSION not found").not.toBeNull();
    expect(Number(m![1]), "bump apps/app/src/lib/engine-version.ts with ENGINE_VERSION").toBe(ENGINE_VERSION);
  });
});
