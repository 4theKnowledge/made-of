import { APIError } from "better-auth/api";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetAllLimiters } from "@/api/rate-limit";

/**
 * POST /api/sign-in/request with the invite gate off (T-0536). The contract
 * suite runs against a dev server with INVITES_REQUIRED=1, where the invite
 * check would answer 400 for a malformed email anyway; here the gate is off,
 * so these prove the route's own validation and error mapping. Since
 * T-0577 the route sends codes only.
 */

const sendVerificationOTP = vi.fn();
const dbSelect = vi.fn();
const gate = vi.hoisted(() => ({ invites: false }));

vi.mock("@/db/client", () => ({
  getDb: () => ({
    select: (...args: unknown[]) => {
      dbSelect(...args);
      return { from: () => ({ where: () => ({ limit: async () => [] }) }) };
    },
  }),
  schema: { authUser: { id: "id", email: "email" } },
}));
vi.mock("@/lib/auth", () => ({
  getAuth: () => ({ api: { sendVerificationOTP } }),
  devSignInCodes: new Map<string, string>(),
  invitesRequired: () => gate.invites,
  stashPendingAnonMerge: vi.fn(),
  stashPendingInvite: vi.fn(),
}));
vi.mock("@/lib/invites", () => ({
  checkInvite: async () => ({ ok: false, reason: "invalid" }),
  normalizeCode: (c: string) => c.trim().toUpperCase(),
}));
vi.mock("@/lib/anon-cookie", () => ({ readAnonIdFrom: () => null }));

const { POST } = await import("./route");

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/sign-in/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

beforeEach(() => {
  resetAllLimiters();
  sendVerificationOTP.mockReset();
  dbSelect.mockReset();
  gate.invites = false;
  vi.unstubAllEnvs();
});

describe("POST /api/sign-in/request, invites off", () => {
  it("refuses a malformed email with 400 before the DB or Better Auth", async () => {
    for (const email of ["not-an-email", "a@", "@b.co", "a b@c.co"]) {
      const res = await post({ email });
      expect(res.status, email).toBe(400);
    }
    expect(dbSelect).not.toHaveBeenCalled();
    expect(sendVerificationOTP).not.toHaveBeenCalled();
  });

  it("refuses missing, blank and non-string emails, bad JSON and a non-string invite", async () => {
    for (const body of [{}, { email: "  " }, { email: 42 }, { email: null }, "{not json", "null", { email: "a@b.co", invite: 5 }]) {
      expect((await post(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(sendVerificationOTP).not.toHaveBeenCalled();
  });

  it("sends a code for a trimmed, lowercased email (an old client's link request too)", async () => {
    sendVerificationOTP.mockResolvedValue({ success: true });
    const res = await post({ email: "  Player@Example.TEST ", callbackURL: "/link", method: "link" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(sendVerificationOTP.mock.calls[0][0].body).toEqual({ email: "player@example.test", type: "sign-in" });
  });

  it("limits codes per address: the sixth in a row is a 429 with Retry-After", async () => {
    sendVerificationOTP.mockResolvedValue({ success: true });
    for (let i = 0; i < 5; i++) expect((await post({ email: "same@example.test" })).status).toBe(200);
    const res = await post({ email: "same@example.test" });
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeTruthy();
    expect(sendVerificationOTP).toHaveBeenCalledTimes(5);
  });

  it("passes a Better Auth 4xx through with its status", async () => {
    sendVerificationOTP.mockRejectedValue(new APIError("TOO_MANY_REQUESTS", { message: "Slow down" }));
    const res = await post({ email: "player@example.test" });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "Slow down" });
  });

  it("is a 500 with a generic message when sending fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    sendVerificationOTP.mockRejectedValue(new Error("Resend error: secret detail"));
    const res = await post({ email: "player@example.test" });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Could not send a sign-in code." });
    log.mockRestore();
  });
});

describe("POST /api/sign-in/request, the App Review login (T-0609)", () => {
  it("with invites required, the review address is let in without one; others aren't", async () => {
    gate.invites = true;
    vi.stubEnv("REVIEW_LOGIN_EMAIL", "review@example.test");
    vi.stubEnv("REVIEW_LOGIN_CODE", "123456");
    sendVerificationOTP.mockResolvedValue({ success: true });
    expect((await post({ email: "Review@Example.test" })).status).toBe(200);
    expect(sendVerificationOTP.mock.calls[0][0].body).toEqual({ email: "review@example.test", type: "sign-in" });
    expect((await post({ email: "player@example.test" })).status).toBe(400);
    expect(sendVerificationOTP).toHaveBeenCalledTimes(1);
  });

  it("with the review login off, the review address needs an invite like anyone", async () => {
    gate.invites = true;
    expect((await post({ email: "review@example.test" })).status).toBe(400);
    expect(sendVerificationOTP).not.toHaveBeenCalled();
  });
});
