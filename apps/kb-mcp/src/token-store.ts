/**
 * Where the production token lives on this machine (KB playbook 4.4): a
 * file outside the repo, `~/.config/made-of/kb-mcp/prod.token` (or under
 * $XDG_CONFIG_HOME), mode 600 in a mode 700 directory. Never in .mcp.json,
 * an environment variable in a committed file, or the agent's chat. WSL has
 * no keychain; a keychain store can replace this file later.
 *
 * Written only by `just kb-mcp-login` (src/login.ts), read by the server at
 * start. A file others can read is refused, not used.
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const TOKEN_SHAPE = /^mo_kb_[A-Za-z0-9_-]{43}$/;

export function tokenPath(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_CONFIG_HOME || join(env.HOME || homedir(), ".config");
  return join(base, "made-of", "kb-mcp", "prod.token");
}

export function saveToken(secret: string, path = tokenPath()): void {
  if (!TOKEN_SHAPE.test(secret)) throw new Error("that is not a Made Of KB token (mo_kb_…)");
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  chmodSync(dirname(path), 0o700);
  writeFileSync(path, secret + "\n", { mode: 0o600 });
  chmodSync(path, 0o600);
}

/** The stored token, or null if there is none. Throws if the file is readable by others. */
export function loadToken(path = tokenPath()): string | null {
  if (!existsSync(path)) return null;
  if (process.platform !== "win32" && (statSync(path).mode & 0o077) !== 0) {
    throw new Error(`${path} is readable by other users: run \`chmod 600 ${path}\`, or log in again`);
  }
  const secret = readFileSync(path, "utf8").trim();
  if (!TOKEN_SHAPE.test(secret)) throw new Error(`${path} does not hold a KB token: log in again`);
  return secret;
}

export function deleteToken(path = tokenPath()): boolean {
  if (!existsSync(path)) return false;
  rmSync(path);
  return true;
}
