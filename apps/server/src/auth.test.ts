/**
 * apps/server: sign-in (T-0567). Better Auth's catch-all hands the raw
 * request to `auth.handler`; /api/sign-in/request keeps the invite gate and
 * carries the guest cookie into the merge stash; /api/dev/login keeps its
 * four fail-closed gates (404 on any failure, before Better Auth is
 * touched) and /api/dev/sign-in its production 404. Better Auth and the
 * database are stubbed; the contract suite signs in for real on :4000.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { resetAllLimiters } from "@/api/rate-limit";
import { signAnonId } from "@/lib/anon-cookie";
import { checkInvite } from "@/lib/invites";
import { createApp } from "./app";
import { PROXIED_SOURCES } from "./proxied";
import { AUTH_ROUTES } from "./routes/auth";

const auth = vi.hoisted(() => ({
  sendVerificationOTP: vi.fn(),
  createVerificationOTP: vi.fn(async () => "123456"),
  handler: vi.fn(),
  devSignInCodes: new Map<string, string>(),
  stashPendingInvite: vi.fn(),
  stashPendingAnonMerge: vi.fn(),
  invitesRequired: vi.fn(() => true),
}));
vi.mock("@/lib/auth", () => ({
  getAuth: () => ({
    api: { sendVerificationOTP: auth.sendVerificationOTP, createVerificationOTP: auth.createVerificationOTP },
    handler: auth.handler,
  }),
  devSignInCodes: auth.devSignInCodes,
  isDevAdminEmail: (e: string) => e.startsWith("admin@"),
  invitesRequired: auth.invitesRequired,
  stashPendingInvite: auth.stashPendingInvite,
  stashPendingAnonMerge: auth.stashPendingAnonMerge,
}));
vi.mock("@/lib/invites", () => ({
  checkInvite: vi.fn(async () => ({ ok: true })),
  normalizeCode: (c: string) => c.trim().toLowerCase(),
}));

/** Fake database: the existing-user lookup answers `db.users`; updates are
 *  recorded. */
const db = vi.hoisted(() => ({ users: [] as { id: string }[], updates: [] as unknown[] }));
vi.mock("@/db/client", async (importOriginal) => {
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "from", "where", "update"]) chain[m] = () => chain;
  chain.limit = async () => db.users;
  chain.set = (v: unknown) => {
    db.updates.push(v);
    return { where: async () => undefined };
  };
  return { ...(await importOriginal<typeof import("@/db/client")>()), getDb: () => chain };
});

const KEY = "test-dev-login-key-0123456789";
const app = createApp();

beforeAll(() => {
  process.env.COMBINE_SIGNING_SECRET = "test-combine-signing-secret-1234567890";
});
afterEach(() => {
  vi.clearAllMocks();
  resetAllLimiters();
  auth.devSignInCodes.clear();
  auth.invitesRequired.mockReturnValue(true);
  db.users = [];
  db.updates = [];
});

/** Run with some env vars set, restoring them after. */
async function withEnv(vars: Record<string, string | undefined>, fn: () => Promise<void>) {
  const env = process.env as Record<string, string | undefined>;
  const prev = Object.fromEntries(Object.keys(vars).map((k) => [k, env[k]]));
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  try {
    await fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete env[k];
      else env[k] = v;
    }
  }
}

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return app.request(`http://localhost:4000${path}`, {
    method: "POST",
    headers: { "cf-connecting-ip": "10.9.0.1", "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** Better Auth's code verify endpoint answers with session cookies. */
function verifyGivesCookies() {
  auth.handler.mockImplementation(
    async () =>
      new Response("{}", {
        status: 200,
        headers: [["set-cookie", "madeof.session_token=tok; Path=/; HttpOnly; SameSite=Lax"]],
      }),
  );
}

it("every sign-in route is served and proxied", () => {
  expect(AUTH_ROUTES.map(([p]) => p)).toEqual(["/api/auth/*", "/api/sign-in/request", "/api/dev/login", "/api/dev/sign-in", "/api/dev/users"]);
  for (const p of ["/api/auth/:path*", "/api/sign-in/request", "/api/dev/login", "/api/dev/sign-in", "/api/dev/users"]) {
    expect(PROXIED_SOURCES).toContain(p);
  }
});

describe("Better Auth catch-all", () => {
  it("hands GET and POST to auth.handler as they came: path, query, cookies, client IP", async () => {
    auth.handler.mockResolvedValue(Response.json({ session: null }));
    const res = await app.request("http://localhost:4000/api/auth/get-session?x=1", {
      headers: { cookie: "madeof.session_token=abc", "cf-connecting-ip": "10.9.1.1" },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ session: null });
    const req = auth.handler.mock.calls[0][0] as Request;
    expect(new URL(req.url).pathname + new URL(req.url).search).toBe("/api/auth/get-session?x=1");
    expect(req.headers.get("cookie")).toBe("madeof.session_token=abc");
    expect(req.headers.get("cf-connecting-ip")).toBe("10.9.1.1");

    auth.handler.mockResolvedValue(new Response(null, { status: 200, headers: [["set-cookie", "madeof.session_token=; Max-Age=0"]] }));
    const out = await post("/api/auth/sign-out", {});
    expect(out.headers.getSetCookie()).toEqual(["madeof.session_token=; Max-Age=0"]);
    expect((auth.handler.mock.calls[1][0] as Request).method).toBe("POST");
  });

  it("other methods: 405, never reaching Better Auth", async () => {
    const res = await app.request("/api/auth/get-session", { method: "PUT" });
    expect(res.status).toBe(405);
    expect(auth.handler).not.toHaveBeenCalled();
  });
});

describe("POST /api/sign-in/request", () => {
  it("invite gate on: a new email needs a valid invite; a bad code says why", async () => {
    const none = await post("/api/sign-in/request", { email: "new@example.test" });
    expect(none.status).toBe(400);
    expect(await none.json()).toEqual({ error: "An invite code is required to sign up." });

    for (const [reason, msg] of [
      ["expired", "That invite code has expired."],
      ["spent", "That invite code has already been used."],
      ["unknown", "That invite code isn't valid."],
    ]) {
      vi.mocked(checkInvite).mockResolvedValueOnce({ ok: false, reason: reason as "expired" });
      const res = await post("/api/sign-in/request", { email: "new@example.test", invite: "X" });
      expect(await res.json()).toEqual({ error: msg });
    }
    expect(auth.sendVerificationOTP).not.toHaveBeenCalled();
  });

  it("a valid invite is stashed for the user-create hook, with the guest's anon id", async () => {
    auth.sendVerificationOTP.mockResolvedValue({ success: true });
    const anon = "0b5c1f7e-1d7a-4c39-9f53-3d5b8f2b9a11";
    const res = await post(
      "/api/sign-in/request",
      { email: " New@Example.TEST ", invite: " Hello ", callbackURL: "https://evil.example/x" },
      { cookie: `other=1; madeof_anon=${anon}.${signAnonId(anon)}` },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(auth.stashPendingInvite).toHaveBeenCalledWith("new@example.test", "hello");
    expect(auth.stashPendingAnonMerge).toHaveBeenCalledWith("new@example.test", anon);
    // A code, never a link (T-0577); the old callbackURL is ignored.
    expect(auth.sendVerificationOTP.mock.calls[0][0].body).toEqual({ email: "new@example.test", type: "sign-in" });
  });

  it("a forged guest cookie is ignored", async () => {
    auth.sendVerificationOTP.mockResolvedValue({ success: true });
    const anon = "0b5c1f7e-1d7a-4c39-9f53-3d5b8f2b9a11";
    await post("/api/sign-in/request", { email: "new@example.test", invite: "hello" }, { cookie: `madeof_anon=${anon}.forged` });
    expect(auth.stashPendingAnonMerge).not.toHaveBeenCalled();
  });

  it("gate off: an invalid code is ignored, a valid one still stashed; returning players skip it", async () => {
    auth.invitesRequired.mockReturnValue(false);
    auth.sendVerificationOTP.mockResolvedValue({ success: true });
    vi.mocked(checkInvite).mockResolvedValueOnce({ ok: false, reason: "unknown" });
    expect((await post("/api/sign-in/request", { email: "a@example.test", invite: "bad" })).status).toBe(200);
    expect(auth.stashPendingInvite).not.toHaveBeenCalled();
    expect((await post("/api/sign-in/request", { email: "a@example.test", invite: "good" })).status).toBe(200);
    expect(auth.stashPendingInvite).toHaveBeenCalledWith("a@example.test", "good");

    auth.invitesRequired.mockReturnValue(true);
    db.users = [{ id: "u1" }];
    expect((await post("/api/sign-in/request", { email: "old@example.test" })).status).toBe(200);
    expect(checkInvite).toHaveBeenCalledTimes(2);
  });
});

describe("POST /api/dev/login: four fail-closed gates", () => {
  const login = (headers: Record<string, string>, body: unknown = { email: "p@example.test" }) =>
    post("/api/dev/login", body, headers);
  const bearer = { authorization: `Bearer ${KEY}` };

  async function expectHidden(res: Response) {
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not found");
  }

  it("404 in production, without DEV_LOGIN_KEY, with x-origin-lock, or without the right bearer", async () => {
    verifyGivesCookies();
    await withEnv({ NODE_ENV: "production", DEV_LOGIN_KEY: KEY, ORIGIN_LOCK_DISABLED: "1" }, async () => {
      await expectHidden(await login(bearer));
    });
    await withEnv({ DEV_LOGIN_KEY: undefined }, async () => {
      await expectHidden(await login(bearer));
    });
    await withEnv({ DEV_LOGIN_KEY: KEY }, async () => {
      await expectHidden(await login({ ...bearer, "x-origin-lock": "anything" }));
      await expectHidden(await login({}));
      await expectHidden(await login({ authorization: KEY }));
      await expectHidden(await login({ authorization: `Bearer ${KEY}x` }));
      await expectHidden(await login({ authorization: "Bearer wrong" }));
    });
    expect(auth.createVerificationOTP).not.toHaveBeenCalled();
    expect(auth.handler).not.toHaveBeenCalled();
  });

  it("all four pass: spends a minted code in process and returns its cookies", async () => {
    verifyGivesCookies();
    await withEnv({ DEV_LOGIN_KEY: KEY }, async () => {
      const res = await login({ ...bearer, host: "localhost:4000", origin: "http://localhost:4000" });
      expect(res.status).toBe(200);
      const cookie = "madeof.session_token=tok; Path=/; HttpOnly; SameSite=Lax";
      expect(await res.json()).toEqual({ ok: true, cookies: [cookie] });
      expect(res.headers.getSetCookie()).toEqual([cookie]);
      const verify = auth.handler.mock.calls[0][0] as Request;
      expect(new URL(verify.url).pathname).toBe("/api/auth/sign-in/email-otp");
      expect(verify.method).toBe("POST");
      expect(await verify.json()).toEqual({ email: "p@example.test", otp: "123456" });
      expect(db.updates).toEqual([]);

      await login(bearer, { email: "admin@example.test" });
      expect(db.updates).toEqual([{ role: "admin" }]);

      expect((await login(bearer, {})).status).toBe(400);
    });
  });

  it("500 when the code doesn't verify", async () => {
    auth.handler.mockResolvedValue(new Response("{}", { status: 400 }));
    await withEnv({ DEV_LOGIN_KEY: KEY }, async () => {
      const res = await login(bearer);
      expect(res.status).toBe(500);
    });
  });
});

describe("POST /api/dev/sign-in", () => {
  it("404 in production", async () => {
    await withEnv({ NODE_ENV: "production", ORIGIN_LOCK_DISABLED: "1" }, async () => {
      const res = await post("/api/dev/sign-in", { email: "p@example.test" });
      expect(res.status).toBe(404);
    });
    expect(auth.createVerificationOTP).not.toHaveBeenCalled();
  });

  it("keyless outside production: session cookies, no cookie list in the body", async () => {
    verifyGivesCookies();
    const res = await post("/api/dev/sign-in", { email: "p@example.test" });
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.getSetCookie()).toHaveLength(1);
    expect((await post("/api/dev/sign-in", "{nope")).status).toBe(400);
  });

  it("500 when the code doesn't verify", async () => {
    auth.handler.mockResolvedValue(new Response("{}", { status: 400 }));
    expect((await post("/api/dev/sign-in", { email: "p@example.test" })).status).toBe(500);
  });
});

describe("POST /api/sign-in/request: the dev hook (T-0577)", () => {
  it("hands back the code just sent only with the dev key, and only once", async () => {
    auth.sendVerificationOTP.mockImplementation(async ({ body }: { body: { email: string } }) => {
      auth.devSignInCodes.set(body.email, "654321");
    });
    db.users = [{ id: "u1" }];
    await withEnv({ DEV_LOGIN_KEY: KEY }, async () => {
      const res = await post("/api/sign-in/request", { email: "old@example.test" }, { "x-dev-key": KEY });
      expect(await res.json()).toEqual({ ok: true, devCode: "654321" });
      expect(auth.devSignInCodes.size).toBe(0);
      const plain = await post("/api/sign-in/request", { email: "old@example.test" });
      expect(await plain.json()).toEqual({ ok: true });
    });
  });
});

describe("GET /api/dev/users: the same four gates", () => {
  const list = (headers: Record<string, string> = {}) =>
    app.request("http://localhost:4000/api/dev/users", { headers: { "cf-connecting-ip": "10.9.0.2", ...headers } });
  const bearer = { authorization: `Bearer ${KEY}` };

  it("404 in production, without DEV_LOGIN_KEY, with x-origin-lock, or without the right bearer", async () => {
    await withEnv({ NODE_ENV: "production", DEV_LOGIN_KEY: KEY, ORIGIN_LOCK_DISABLED: "1" }, async () => {
      expect((await list(bearer)).status).toBe(404);
    });
    await withEnv({ DEV_LOGIN_KEY: undefined }, async () => {
      expect((await list(bearer)).status).toBe(404);
    });
    await withEnv({ DEV_LOGIN_KEY: KEY }, async () => {
      expect((await list({ ...bearer, "x-origin-lock": "x" })).status).toBe(404);
      expect((await list()).status).toBe(404);
      expect((await list({ authorization: "Bearer wrong" })).status).toBe(404);
    });
  });

  it("lists admins then players, labelled; a default player when none is set", async () => {
    await withEnv({ DEV_LOGIN_KEY: KEY, DEV_ADMIN_EMAILS: "A@example.test", DEV_PLAYER_EMAILS: undefined }, async () => {
      const res = await list(bearer);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const { users } = (await res.json()) as { users: { email: string; label: string; role: string }[] };
      expect(users.map((u) => [u.label, u.role])).toEqual([
        ["admin", "admin"],
        ["player", "user"],
      ]);
      expect(users[0].email).toBe("a@example.test");
    });
    await withEnv(
      { DEV_LOGIN_KEY: KEY, DEV_ADMIN_EMAILS: undefined, DEV_PLAYER_EMAILS: "p1@example.test, p2@example.test,a@example.test" },
      async () => {
        const { users } = (await (await list(bearer)).json()) as { users: { label: string; role: string }[] };
        expect(users.map((u) => u.label)).toEqual(["player 1", "player 2", "player 3"]);
      },
    );
  });
});
