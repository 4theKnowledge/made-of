/**
 * HTTP harness for the contract tests (T-0498).
 *
 * The tests talk to a running server over HTTP, never to handlers in
 * process, so the same suite can be pointed at the Phase 2 server unchanged
 * (CONTRACT_BASE_URL). Run with `just contract` or `npm run test:contract`
 * where the app's deps and DATABASE_URL are available (the dev container).
 *
 * Isolation
 * - Every Client sends its own CF-Connecting-IP, so rate-limit buckets
 *   never collide between tests (the dev server keys limits on it).
 * - Signed-in clients are throwaway `contract-*@example.test` users minted
 *   through /api/dev/login and deleted through DELETE /api/account by
 *   `cleanup()` (call it in afterAll).
 */

import { randomBytes } from "node:crypto";
import { expect } from "vitest";
import type { z } from "zod";
import type { ApiAuth } from "@made-of/contract/client";
import { routes } from "@made-of/contract/routes";

export const BASE_URL = (process.env.CONTRACT_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const DEV_LOGIN_KEY = process.env.DEV_LOGIN_KEY ?? "";

export interface Res {
  status: number;
  headers: Headers;
  text: string;
  /** Parsed JSON body, or undefined when the body isn't JSON. */
  json: unknown;
}

let ipCounter = 0;
/** A private address no other test uses. */
function freshIp(): string {
  ipCounter += 1;
  const r = randomBytes(2);
  return `10.${r[0]}.${r[1]}.${ipCounter % 250 || 1}`;
}

export class Client {
  readonly ip = freshIp();
  private cookies = new Map<string, string>();
  email: string | null = null;

  get signedIn(): boolean {
    return this.email !== null;
  }

  async req(
    method: string,
    path: string,
    opts: { query?: Record<string, string>; body?: unknown; headers?: Record<string, string>; cookies?: boolean } = {},
  ): Promise<Res> {
    const url = new URL(BASE_URL + path);
    for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
    const headers: Record<string, string> = { "cf-connecting-ip": this.ip, ...opts.headers };
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    if (opts.cookies !== false && this.cookies.size) {
      headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    }
    const res = await fetch(url, {
      method,
      headers,
      body: opts.body === undefined ? undefined : typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body),
      redirect: "manual",
    });
    if (opts.cookies !== false) this.keepCookies(res);
    const text = await res.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return { status: res.status, headers: res.headers, text, json };
  }

  get(path: string, query?: Record<string, string>, headers?: Record<string, string>) {
    return this.req("GET", path, { query, headers });
  }

  post(path: string, body?: unknown, headers?: Record<string, string>) {
    return this.req("POST", path, { body: body ?? {}, headers });
  }

  /**
   * This client as the typed apiClient's auth (T-0568): its own IP and
   * cookies on every request, and Set-Cookie kept from every response.
   */
  apiAuth(): ApiAuth {
    return {
      headers: () => ({
        "cf-connecting-ip": this.ip,
        ...(this.cookies.size ? { cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ") } : {}),
      }),
      fetch: async (url, init) => {
        const res = await fetch(url, { ...init, redirect: "manual" });
        this.keepCookies(res);
        return res;
      },
    };
  }

  private keepCookies(res: Response) {
    for (const line of res.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(";");
      const eq = pair.indexOf("=");
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const expired = attrs.some((a) => /max-age=0\b/i.test(a.trim())) || value === "";
      if (expired) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  /** Sign in as a fresh throwaway user (created on first sign-in). */
  async signIn(tag: string): Promise<this> {
    return this.loginAs(`contract-${tag}-${randomBytes(5).toString("hex")}@example.test`);
  }

  /** A new session for the same user, e.g. after changing its role. */
  async refreshSession(): Promise<this> {
    if (!this.email) throw new Error("not signed in");
    return this.loginAs(this.email);
  }

  private async loginAs(email: string): Promise<this> {
    if (!DEV_LOGIN_KEY) throw new Error("DEV_LOGIN_KEY is not set; signed-in contract tests need it");
    const res = await fetch(`${BASE_URL}/api/dev/login`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${DEV_LOGIN_KEY}`,
        "content-type": "application/json",
        "cf-connecting-ip": this.ip,
      },
      body: JSON.stringify({ email }),
    });
    if (!res.ok) throw new Error(`dev login failed: ${res.status}`);
    this.keepCookies(res);
    this.email = email;
    live.add(this);
    return this;
  }

  /** Delete the account (and its data) through the player-facing route. */
  async deleteAccount(): Promise<void> {
    if (!this.email) return;
    const res = await this.req("DELETE", "/api/account");
    if (res.status !== 200) throw new Error(`delete account failed: ${res.status}`);
    this.email = null;
    this.cookies.clear();
    live.delete(this);
  }
}

const live = new Set<Client>();

/** Delete every throwaway account still alive. Call in afterAll. */
export async function cleanup(): Promise<void> {
  if (process.env.CONTRACT_KEEP_USERS) return;
  await Promise.all([...live].map((c) => c.deleteAccount().catch(() => {})));
}

export const guest = () => new Client();
export const user = (tag: string) => new Client().signIn(tag);

type Routes = typeof routes;
/** Route keys that have a JSON response schema. */
type WithResponse = { [K in keyof Routes]: Routes[K] extends { response: z.ZodType } ? K : never }[keyof Routes];
export type ContractBody<K extends WithResponse> = Routes[K] extends { response: infer S extends z.ZodType } ? z.infer<S> : never;

/**
 * Assert a response matches the route's contract: the status, then the body
 * against the route's response schema. Returns the parsed body, typed.
 */
export function expectContract<K extends WithResponse>(key: K, res: Res, status = 200): ContractBody<K> {
  expect(res.status, `${key}: ${res.text.slice(0, 300)}`).toBe(status);
  const schema = (routes[key] as { response: z.ZodType }).response;
  const parsed = schema.safeParse(res.json);
  if (!parsed.success) {
    throw new Error(
      `${key} broke its contract:\n${parsed.error.issues
        .slice(0, 12)
        .map((i) => `  ${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("\n")}\nbody: ${res.text.slice(0, 600)}`,
    );
  }
  return parsed.data as ContractBody<K>;
}

/** Assert an error status (and a JSON `{ error }` body when the route sends one). */
export function expectError(res: Res, status: number): void {
  expect(res.status, res.text.slice(0, 300)).toBe(status);
}

/**
 * Check a route's limit from one client (one IP): send `limit + 20` requests
 * at once, so the bucket can't refill meanwhile (requests take ~150 ms each
 * on the dev server, and a 60/min bucket refills one a second). At least
 * `limit` must get through and some must be refused with Retry-After.
 */
export async function expectRateLimit(send: () => Promise<Res>, limit: number): Promise<void> {
  const res = await Promise.all(Array.from({ length: limit + 20 }, send));
  const limited = res.filter((r) => r.status === 429);
  expect(limited.length, "some requests refused").toBeGreaterThan(0);
  expect(limited[0].headers.get("retry-after"), "429 carries Retry-After").toBeTruthy();
  const allowed = res.length - limited.length;
  expect(allowed, "requests allowed before the 429s").toBeGreaterThanOrEqual(limit);
  expect(allowed).toBeLessThanOrEqual(Math.ceil(limit * 1.2) + 2);
}
