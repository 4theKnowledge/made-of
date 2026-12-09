import { describe, expect, it } from "vitest";
import { signUnsubscribe, verifyUnsubscribe } from "./token";

const KEY = "test-secret-at-least-16-chars";

describe("unsubscribe tokens", () => {
  it("round-trips", () => {
    const sig = signUnsubscribe("u1", "daily_reminder", "email", KEY)!;
    expect(verifyUnsubscribe("u1", "daily_reminder", "email", sig, KEY)).toBe(true);
  });
  it("is bound to the user, kind and channel", () => {
    const sig = signUnsubscribe("u1", "daily_reminder", "email", KEY)!;
    expect(verifyUnsubscribe("u2", "daily_reminder", "email", sig, KEY)).toBe(false);
    expect(verifyUnsubscribe("u1", "other", "email", sig, KEY)).toBe(false);
    expect(verifyUnsubscribe("u1", "daily_reminder", "push", sig, KEY)).toBe(false);
  });
  it("rejects a different key, empty sig, or no key", () => {
    const sig = signUnsubscribe("u1", "daily_reminder", "email", KEY)!;
    expect(verifyUnsubscribe("u1", "daily_reminder", "email", sig, "another-secret-of-16+")).toBe(false);
    expect(verifyUnsubscribe("u1", "daily_reminder", "email", "", KEY)).toBe(false);
    expect(signUnsubscribe("u1", "daily_reminder", "email", null)).toBeNull();
  });
});
