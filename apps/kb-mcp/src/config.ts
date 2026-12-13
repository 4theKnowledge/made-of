/**
 * Where the KB MCP points and how it signs in (playbook 4.3, 4.4). Two
 * fixed targets, no free-form production URL:
 *
 * - `local`: a dev server on this machine, signed in through POST
 *   /api/dev/login. The origin must be a loopback address: the dev-login
 *   key is only ever sent to this machine.
 * - `prod`: https://madeof.app with an admin token (T-0690), read from the
 *   token store (src/token-store.ts) and only ever sent to that origin.
 *   Chosen per server, not per call: a second .mcp.json entry,
 *   `made-of-kb-prod`, starts with KB_TARGET=prod.
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadToken, tokenPath } from "./token-store";

export interface LocalTarget {
  name: "local";
  origin: string;
  devLoginKey: string;
  email: string;
}

export interface ProdTarget {
  name: "prod";
  origin: typeof PROD_ORIGIN;
  token: string;
}

export type Target = LocalTarget | ProdTarget;

/** The one production origin. Not configurable: a token is only ever sent here. */
export const PROD_ORIGIN = "https://madeof.app";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/** A value from the repo's .env.local, as `just login` reads it. */
function envLocal(key: string, file = resolve(REPO_ROOT, ".env.local")): string | undefined {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
  let value: string | undefined;
  for (const line of text.split("\n")) {
    const m = line.match(new RegExp(`^${key}=(.*)$`));
    if (m) value = m[1].trim().replace(/^["']|["']$/g, "");
  }
  return value || undefined;
}

export function isLoopback(origin: string): boolean {
  try {
    const u = new URL(origin);
    return u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}

export function loadTarget(env: NodeJS.ProcessEnv = process.env, readToken: () => string | null = () => loadToken(tokenPath(env))): Target {
  const target = env.KB_TARGET ?? "local";
  if (target === "prod") {
    if (env.KB_API_ORIGIN && env.KB_API_ORIGIN.replace(/\/$/, "") !== PROD_ORIGIN) {
      throw new Error(`KB_API_ORIGIN can't move the prod target: it is always ${PROD_ORIGIN}`);
    }
    const token = readToken();
    if (!token) throw new Error("no production token on this machine: mint one on /admin/kb (Tokens), then run `just kb-mcp-login`");
    return { name: "prod", origin: PROD_ORIGIN, token };
  }
  if (target !== "local") throw new Error(`KB_TARGET=${target}: the targets are "local" and "prod"`);
  const origin = (env.KB_API_ORIGIN ?? "http://localhost:3000").replace(/\/$/, "");
  if (!isLoopback(origin)) {
    throw new Error(`KB_API_ORIGIN must be a loopback http origin for the local target, got ${origin}`);
  }
  const devLoginKey = env.DEV_LOGIN_KEY ?? envLocal("DEV_LOGIN_KEY");
  const email = env.KB_ADMIN_EMAIL ?? envLocal("NEXT_PUBLIC_DEV_ADMIN_EMAIL");
  if (!devLoginKey) throw new Error("DEV_LOGIN_KEY is not set (environment or .env.local)");
  if (!email) throw new Error("KB_ADMIN_EMAIL is not set (environment, or NEXT_PUBLIC_DEV_ADMIN_EMAIL in .env.local)");
  return { name: "local", origin, devLoginKey, email };
}
