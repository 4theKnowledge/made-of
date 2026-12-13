#!/usr/bin/env node
/**
 * `just kb-mcp-login` / `just kb-mcp-logout` / `just kb-mcp-status`
 * (T-0690, playbook 4.4). You run this yourself, in a terminal: it asks for
 * the token at a hidden prompt, checks it against production, and saves it
 * to the token store (mode 600). The agent never sees it.
 */

import { stdin, stdout } from "node:process";
import { AdminClient } from "./client";
import { PROD_ORIGIN } from "./config";
import { deleteToken, loadToken, saveToken, tokenPath, TOKEN_SHAPE } from "./token-store";

interface Me {
  token: { label: string; scopes: string[]; expiresAt: string } | null;
}

/** Read a line without echoing it. */
function hiddenPrompt(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!stdin.isTTY) return reject(new Error("run this in a terminal: the token is read at a hidden prompt"));
    stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const done = (err?: Error) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off("data", onData);
      stdout.write("\n");
      if (err) reject(err);
      else resolve(value.trim());
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") return done();
        if (ch === "\u0003") return done(new Error("cancelled"));
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

async function describe(token: string): Promise<Me["token"]> {
  const api = new AdminClient({ name: "prod", origin: PROD_ORIGIN, token });
  return (await api.request<Me>("GET", "/api/admin/kb/tokens/me")).token;
}

async function main() {
  const [cmd, flag] = process.argv.slice(2);
  if (flag !== "--prod") throw new Error("usage: login|logout|status --prod");
  const path = tokenPath();
  if (cmd === "logout") {
    console.log(deleteToken(path) ? `Removed ${path}.` : "No token stored.");
    console.log("Revoke it on /admin/kb (Tokens) too if it may have leaked.");
    return;
  }
  if (cmd === "status") {
    const token = loadToken(path);
    if (!token) return console.log("No production token stored. Mint one on /admin/kb (Tokens), then run `just kb-mcp-login`.");
    const me = await describe(token);
    console.log(`Production token "${me?.label}": ${me?.scopes.join(", ")}; expires ${me?.expiresAt}.`);
    return;
  }
  if (cmd !== "login") throw new Error("usage: login|logout|status --prod");
  const secret = await hiddenPrompt(`Paste the token from ${PROD_ORIGIN}/admin/kb?tab=tokens (hidden): `);
  if (!TOKEN_SHAPE.test(secret)) throw new Error("that is not a Made Of KB token (mo_kb_…)");
  const me = await describe(secret);
  if (!me) throw new Error("production did not recognise that as a token");
  saveToken(secret, path);
  console.log(`Saved "${me.label}" (${me.scopes.join(", ")}; expires ${me.expiresAt}) to ${path}, mode 600.`);
  console.log("Restart Claude Code, then use the made-of-kb-prod server.");
}

main().catch((e) => {
  console.error(`kb-mcp: ${(e as Error).message}`);
  process.exit(1);
});
