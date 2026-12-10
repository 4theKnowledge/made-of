import { APIError } from "better-auth/api";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * POST /api/sign-in/request with the invite gate off (T-0536). The contract
 * suite runs against a dev server with INVITES_REQUIRED=1, where the invite
 * check would answer 400 for a malformed email anyway; here the gate is off,
 * so these prove the route's own validation and error mapping.
 */

const signInMagicLink = vi.fn();
const dbSelect = vi.fn();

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
  getAuth: () => ({ api: { signInMagicLink } }),
  invitesRequired: () => false,
  stashPendingAnonMerge: vi.fn(),
  stashPendingInvite: vi.fn(),
}));
vi.mock("@/lib/invites", () => ({
  checkInvite: async () => ({ ok: false, reason: "invalid" }),
  normalizeCode: (c: string) => c.trim().toUpperCase(),
}));
vi.mock("@/lib/anon-session", () => ({ readAnonId: async () => null }));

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
  signInMagicLink.mockReset();
  dbSelect.mockReset();
});

describe("POST /api/sign-in/request, invites off", () => {
  it("refuses a malformed email with 400 before the DB or Better Auth", async () => {
    for (const email of ["not-an-email", "a@", "@b.co", "a b@c.co"]) {
      const res = await post({ email });
      expect(res.status, email).toBe(400);
    }
    expect(dbSelect).not.toHaveBeenCalled();
    expect(signInMagicLink).not.toHaveBeenCalled();
  });

  it("refuses missing, blank and non-string emails, bad JSON and a non-string invite", async () => {
    for (const body of [{}, { email: "  " }, { email: 42 }, { email: null }, "{not json", "null", { email: "a@b.co", invite: 5 }]) {
      expect((await post(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(signInMagicLink).not.toHaveBeenCalled();
  });

  it("sends a trimmed, lowercased email on to Better Auth", async () => {
    signInMagicLink.mockResolvedValue({ status: true });
    const res = await post({ email: "  Player@Example.TEST ", callbackURL: "/link" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(signInMagicLink.mock.calls[0][0].body).toEqual({ email: "player@example.test", callbackURL: "/link" });
  });

  it("passes a Better Auth 4xx through with its status", async () => {
    signInMagicLink.mockRejectedValue(new APIError("TOO_MANY_REQUESTS", { message: "Slow down" }));
    const res = await post({ email: "player@example.test" });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "Slow down" });
  });

  it("is a 500 with a generic message when sending fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    signInMagicLink.mockRejectedValue(new Error("Resend error: secret detail"));
    const res = await post({ email: "player@example.test" });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Could not send sign-in link." });
    log.mockRestore();
  });
});
