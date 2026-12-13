/**
 * Test helpers for the local compose stack: a throwaway player through dev
 * login, and psql through the compose db container for fixtures and
 * cleanup. Tests only; the server itself never touches the database.
 */

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadTarget } from "./config";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/** Run SQL in the compose database; returns rows as arrays of strings. */
export function sql(query: string): string[][] {
  const out = execFileSync("docker", ["compose", "exec", "-T", "db", "psql", "-U", "made_of", "-d", "made_of", "-AtF", "\t", "-c", query], {
    cwd: REPO,
    encoding: "utf8",
  });
  return out
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => l.split("\t"));
}

export const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** A signed-in throwaway player; `del` removes the account. */
export async function player(origin: string) {
  const target = loadTarget({ ...process.env, KB_TARGET: "local", KB_API_ORIGIN: origin });
  if (target.name !== "local") throw new Error("the test stack is local only");
  const { devLoginKey } = target;
  const email = `kb-mcp-test-${randomBytes(5).toString("hex")}@example.test`;
  const res = await fetch(`${origin}/api/dev/login`, {
    method: "POST",
    headers: { authorization: `Bearer ${devLoginKey}`, "content-type": "application/json" },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) throw new Error(`dev login failed: ${res.status}`);
  const cookie = res.headers.getSetCookie().map((l) => l.split(";")[0]).join("; ");
  const call = (method: string, path: string, body?: unknown) =>
    fetch(origin + path, {
      method,
      headers: { cookie, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  return { email, call, del: () => call("DELETE", "/api/account") };
}
