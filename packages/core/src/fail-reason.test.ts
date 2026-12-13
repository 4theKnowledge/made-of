import { describe, expect, it } from "vitest";
import { failReason, failStatus, failText } from "./fail-reason";

const http = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

describe("failReason (T-0715)", () => {
  it("reads the status any API error carries", () => {
    expect(failReason(http(0))).toBe("offline");
    expect(failReason(http(401))).toBe("signed-out");
    expect(failReason(http(429))).toBe("busy");
    expect(failReason(http(500))).toBe("server");
    expect(failReason(http(503))).toBe("server");
    expect(failReason(http(404))).toBe("other");
  });

  it("a network failure or a timeout is offline", () => {
    expect(failReason(new TypeError("Network request failed"))).toBe("offline");
    const abort = new Error("aborted");
    abort.name = "AbortError";
    expect(failReason(abort)).toBe("offline");
  });

  it("anything else is other, with no status", () => {
    expect(failReason("boom")).toBe("other");
    expect(failReason(null)).toBe("other");
    expect(failStatus(new Error("x"))).toBeNull();
  });
});

describe("failText", () => {
  it("never blames the connection for a refused session", () => {
    const text = failText(http(401), { lead: "That move didn’t happen." });
    expect(text).toBe("That move didn’t happen. You’re signed out on this device. Sign in to carry on.");
    expect(text).not.toMatch(/connection|reach/i);
  });

  it("offline asks to check the signal, with the right retry", () => {
    expect(failText(http(0))).toBe("No connection to Made Of. Check your signal or Wi-Fi, then try again.");
    expect(failText(http(0), { retry: "pull" })).toBe(
      "No connection to Made Of. Check your signal or Wi-Fi, then pull down to try again.",
    );
  });

  it("server and unknown failures say so, with the code when there is one", () => {
    expect(failText(http(502))).toBe("Made Of had a problem on its side. Try again.");
    expect(failText(http(404), { retry: "pull" })).toBe("Something went wrong (error 404). Pull down to try again.");
    expect(failText("boom")).toBe("Something went wrong. Try again.");
  });
});
