/**
 * GET /api/dev/users: the dev accounts to sign in as with one tap (the app's
 * development-only Dev sign in, T-0577). Behind the same four gates as
 * /api/dev/login (./gate.ts); 404 otherwise. The emails come only from here,
 * never from the app bundle.
 *
 * Admins are DEV_ADMIN_EMAILS (promoted on sign-in, src/lib/auth.ts); plain
 * players are DEV_PLAYER_EMAILS, or one default throwaway player. The seed
 * makes no users: each is created on its first dev sign-in.
 */

import { json, text } from "@/api/respond";
import { devLoginGatesPass } from "./gate";

const DEFAULT_PLAYER = "dev-player@example.test";

function list(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export interface DevUser {
  email: string;
  label: string;
  role: "admin" | "user";
}

export function devUsers(): DevUser[] {
  const admins = list(process.env.DEV_ADMIN_EMAILS);
  const players = list(process.env.DEV_PLAYER_EMAILS).filter((e) => !admins.includes(e));
  if (players.length === 0) players.push(DEFAULT_PLAYER);
  const label = (base: string, i: number, n: number) => (n > 1 ? `${base} ${i + 1}` : base);
  return [
    ...admins.map((email, i) => ({ email, label: label("admin", i, admins.length), role: "admin" as const })),
    ...players.map((email, i) => ({ email, label: label("player", i, players.length), role: "user" as const })),
  ];
}

export async function GET(req: Request): Promise<Response> {
  if (!devLoginGatesPass(req)) return text("Not found", 404);
  return json({ users: devUsers() }, 200, { "cache-control": "no-store" });
}
