/**
 * A typed HTTP client of /api/admin/* (playbook 4.1): never a database
 * client, so every invariant, sanitiser, audit row and snapshot reload the
 * admin routes apply keeps applying.
 *
 * Every request carries `x-made-of-client: kb-mcp` so audit rows can tell
 * MCP writes apart. It never sends `app` (that would trigger the native
 * app's step-up rule). Cookies and headers never leave this module.
 */

import { isAllowed, type Method } from "./allowlist";
import type { Target } from "./config";

export const CLIENT_HEADER = "kb-mcp";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
    message: string,
  ) {
    super(message);
  }
}

export class AdminClient {
  private cookie: string | null = null;

  constructor(
    readonly target: Target,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** Sign in through the dev-login route; keeps the session cookie in memory. */
  private async signIn(): Promise<void> {
    const res = await this.fetchImpl(`${this.target.origin}/api/dev/login`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.target.devLoginKey}`,
        "content-type": "application/json",
        "x-made-of-client": CLIENT_HEADER,
      },
      body: JSON.stringify({ email: this.target.email }),
    });
    if (!res.ok) {
      throw new ApiError(res.status, null, `dev login failed (${res.status}): is the dev server running with DEV_LOGIN_KEY set?`);
    }
    const pairs = res.headers.getSetCookie().map((line) => line.split(";")[0]);
    if (!pairs.length) throw new ApiError(500, null, "dev login returned no session cookie");
    this.cookie = pairs.join("; ");
  }

  async request<T = unknown>(
    method: Method,
    path: string,
    opts: { query?: Record<string, string | number | undefined>; body?: unknown } = {},
  ): Promise<T> {
    if (!isAllowed(method, path, opts.body, this.target.name)) {
      throw new Error(`kb-mcp: ${method} ${path} with keys [${Object.keys(opts.body ?? {}).join(", ")}] is not on the allowlist`);
    }
    const url = new URL(this.target.origin + path);
    for (const [k, v] of Object.entries(opts.query ?? {})) {
      if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!this.cookie) await this.signIn();
      const res = await this.fetchImpl(url, {
        method,
        headers: {
          cookie: this.cookie!,
          "x-made-of-client": CLIENT_HEADER,
          ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        redirect: "manual",
      });
      if (res.status === 401 && attempt === 0) {
        this.cookie = null;
        continue;
      }
      const text = await res.text();
      let json: unknown;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = text;
      }
      if (!res.ok) {
        const err = (json as { error?: string } | null)?.error ?? res.statusText;
        throw new ApiError(res.status, json, `${method} ${path} → ${res.status} ${err}`);
      }
      return json as T;
    }
    throw new ApiError(401, null, "unauthorized after signing in again");
  }

  /** GET /api/admin/bulk/pictogram-style returns markdown, not JSON. */
  async text(path: string): Promise<string> {
    const out = await this.request<unknown>("GET", path);
    return typeof out === "string" ? out : JSON.stringify(out);
  }
}
