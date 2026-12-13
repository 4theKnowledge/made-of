/**
 * Where the KB MCP points and how it signs in.
 *
 * Phase 1 to 3 (playbook section 4.3): one target, `local`, a dev server on
 * this machine, signed in through POST /api/dev/login. The origin must be a
 * loopback address: the dev-login key is only ever sent to this machine.
 * Production (`prod`, a scoped token) is Phase 4 and not built yet.
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface Target {
  name: "local";
  origin: string;
  devLoginKey: string;
  email: string;
}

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

export function loadTarget(env: NodeJS.ProcessEnv = process.env): Target {
  const target = env.KB_TARGET ?? "local";
  if (target !== "local") {
    throw new Error(`KB_TARGET=${target}: only "local" exists until Phase 4 (playbook 4.4)`);
  }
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
