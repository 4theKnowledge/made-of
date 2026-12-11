/**
 * Anonymous session for server-authoritative Combine runs (T-0175).
 *
 * Combine allows guest play (no sign-in). To tie mid-run state to a
 * stable identity we hand out a UUID in a cookie, HMAC-signed with the
 * server's `COMBINE_SIGNING_SECRET`, so the client can't forge or mutate
 * it. On sign-in a merge hook rewrites `combine_runs.owner_kind='user'`
 * for the then-signed-in user (see `src/lib/auth.ts`).
 *
 * The cookie value is `<uuid>.<base64url-hmac>`. Anything else — missing
 * cookie, wrong signature, malformed — is treated as "no anon id yet"
 * and a fresh one is minted.
 *
 * Importantly, this module does NOT run on module load. Reading/minting
 * happens on each request via `getAnonId()` so it works with Next's
 * per-request header stores.
 */

import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import {
  ANON_COOKIE_MAX_AGE_SEC,
  ANON_COOKIE_NAME as COOKIE_NAME,
  parseAnonCookie as parse,
  signAnonId as sign,
} from "./anon-cookie";
import { getSession } from "./session";
import { isProduction } from "@/lib/runtime";

// The cookie's name, signing and parsing live in ./anon-cookie, framework
// free, so apps/server can read it from a request's headers (T-0567).
const COOKIE_MAX_AGE_SEC = ANON_COOKIE_MAX_AGE_SEC;

/** Read the current request's anon id, or null if none is set. Does
 *  NOT mint a new one — use `getOrMintAnonId()` when you need identity
 *  for a write. Separated so read-only routes don't produce Set-Cookie
 *  headers unnecessarily. */
export async function readAnonId(): Promise<string | null> {
  const jar = await cookies();
  return parse(jar.get(COOKIE_NAME)?.value);
}

/** Read the anon id, minting + setting the cookie if absent or invalid.
 *  Returns the stable id. Must be called from a route that can set
 *  response cookies (any Next Route Handler or Server Action). */
export async function getOrMintAnonId(): Promise<string> {
  const jar = await cookies();
  const existing = parse(jar.get(COOKIE_NAME)?.value);
  if (existing) return existing;
  const id = randomUUID();
  const value = `${id}.${sign(id)}`;
  jar.set(COOKIE_NAME, value, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProduction(),
    maxAge: COOKIE_MAX_AGE_SEC,
    path: "/",
  });
  return id;
}

export type RunOwner =
  | { kind: "user"; id: string }
  | { kind: "anon"; id: string };

/** Identify the current request's "run owner" — a Better Auth user id
 *  when signed in, else the signed anon id. For reads (no write), pass
 *  `{ mint: false }` to avoid setting a cookie on every GET. */
export async function getRunOwner(
  opts: { mint?: boolean } = {},
): Promise<RunOwner | null> {
  const session = await getSession();
  const userId = session?.user?.id;
  if (userId) return { kind: "user", id: userId };
  const anonId = opts.mint === false ? await readAnonId() : await getOrMintAnonId();
  if (!anonId) return null;
  return { kind: "anon", id: anonId };
}
