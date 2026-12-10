/**
 * The server reads sessions from the request's headers alone
 * (src/lib/request-session.ts, T-0548): no Next request context. Better
 * Auth is stubbed; the contract suite signs in for real on :4000.
 */

import { describe, expect, it, vi } from "vitest";
import { getSessionFor, sessionUserId } from "@/lib/request-session";

const getSession = vi.fn(async ({ headers }: { headers: Headers }) =>
  headers.get("cookie") === "madeof.session_token=good" ? { user: { id: "u1" }, session: {} } : null,
);
vi.mock("@/lib/auth", () => ({ getAuth: () => ({ api: { getSession } }) }));

describe("request sessions", () => {
  it("passes the request's own headers to Better Auth", async () => {
    const headers = new Headers({ cookie: "madeof.session_token=good" });
    expect(await getSessionFor(headers)).toMatchObject({ user: { id: "u1" } });
    expect(getSession).toHaveBeenCalledWith({ headers });
  });

  it("the user id, or null without a valid session", async () => {
    expect(await sessionUserId(new Headers({ cookie: "madeof.session_token=good" }))).toBe("u1");
    expect(await sessionUserId(new Headers({ cookie: "madeof.session_token=bad" }))).toBeNull();
    expect(await sessionUserId(new Headers())).toBeNull();
  });
});
