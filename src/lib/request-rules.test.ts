import { describe, expect, it } from "vitest";
import { isItemOgImagePath, isStealthPublic, itemPageSlug, itemPreviewPath, stealthRefusalNote } from "./request-rules";

describe("item preview paths in stealth mode (T-0592)", () => {
  it("matches an item's Open Graph image exactly", () => {
    expect(isItemOgImagePath("/i/water/opengraph-image")).toBe(true);
    expect(isItemOgImagePath("/i/table-salt/opengraph-image")).toBe(true);
  });

  it("does not open the rest of /i", () => {
    for (const p of [
      "/i/water",
      "/i/water/preview",
      "/i/opengraph-image",
      "/i//opengraph-image",
      "/i/water/opengraph-image/x",
      "/i/water/opengraph-imagex",
      "/i/a/b/opengraph-image",
      "/i/../opengraph-image",
      "/explore/water/opengraph-image",
    ]) {
      expect(isItemOgImagePath(p), p).toBe(false);
      expect(isStealthPublic(p), p).toBe(false);
    }
  });

  it("is on the stealth allowlist", () => {
    expect(isStealthPublic("/i/water/opengraph-image")).toBe(true);
  });

  it("reads the slug off an item page path only", () => {
    expect(itemPageSlug("/i/water")).toBe("water");
    expect(itemPageSlug("/i/water/")).toBeNull();
    expect(itemPageSlug("/i/water/opengraph-image")).toBeNull();
    expect(itemPageSlug("/i/water/preview")).toBeNull();
    expect(itemPageSlug("/i/")).toBeNull();
    expect(itemPageSlug("/i/..")).toBeNull();
    expect(itemPageSlug("/explore/water")).toBeNull();
    expect(itemPreviewPath("water")).toBe("/i/water/preview");
  });
});

describe("stealth allowlist for the app's signed-out screen (T-0599)", () => {
  it("opens pictograms, the active banner and the version check", () => {
    for (const p of ["/api/pictograms/item/water", "/api/pictograms/kind/cosmic", "/api/banners/active", "/api/version"]) {
      expect(isStealthPublic(p), p).toBe(true);
    }
  });

  it("keeps the rest of the API behind sign-in", () => {
    for (const p of ["/api/banners", "/api/leaderboard", "/api/items/directory", "/api/home", "/api/versions"]) {
      expect(isStealthPublic(p), p).toBe(false);
    }
  });
});

describe("stealthRefusalNote (T-0715)", () => {
  it("names a failed session check, never the visitor", () => {
    expect(stealthRefusalNote("POST", "/api/combine/runs/x/move", { kind: "status", status: 429 })).toBe(
      "[stealth-gate] refused POST /api/combine/runs/x/move: get-session answered 429",
    );
    expect(stealthRefusalNote("GET", "/api/home", { kind: "threw", name: "TypeError" })).toBe(
      "[stealth-gate] refused GET /api/home: get-session threw TypeError",
    );
  });

  it("logs a cookie whose session is gone", () => {
    expect(stealthRefusalNote("GET", "/api/home", { kind: "session", session: null })).toBe(
      "[stealth-gate] refused GET /api/home: the cookie's session is gone (expired or signed out)",
    );
  });

  it("stays quiet for anonymous and full sessions", () => {
    expect(stealthRefusalNote("GET", "/api/home", { kind: "session", session: { user: { isAnonymous: true } } })).toBeNull();
    expect(stealthRefusalNote("GET", "/api/home", { kind: "session", session: { user: { isAnonymous: false } } })).toBeNull();
  });
});
