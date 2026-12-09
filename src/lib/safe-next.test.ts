import { describe, expect, it } from "vitest";
import { safeNext } from "./safe-next";

describe("safeNext", () => {
  it("keeps same-site paths", () => {
    expect(safeNext("/combine?m=daily")).toBe("/combine?m=daily");
    expect(safeNext("/combine/s?d=2026-12-09&s=10")).toBe("/combine/s?d=2026-12-09&s=10");
  });

  it("falls back for anything that could leave the site", () => {
    for (const bad of [
      null,
      "",
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "javascript:alert(1)",
      "combine",
      "/a\nb",
    ]) {
      expect(safeNext(bad)).toBe("/account");
    }
  });
});
