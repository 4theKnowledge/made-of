/**
 * Who a Combine request is from (T-0566): the Better Auth session and the
 * run owner, read from the request's own headers, so the Combine handlers
 * in src/api/combine run unchanged under Next (the fallback) and apps/server.
 * The Next-only equivalents are getSession/isAdmin (src/lib/session.ts) and
 * getRunOwner (src/lib/anon-session.ts); these give the same answers.
 *
 * The session is looked up once per request and shared by every caller.
 */

import { randomUUID } from "node:crypto";
import { getSessionFor } from "@/lib/request-session";
import { ANON_COOKIE_MAX_AGE_SEC, ANON_COOKIE_NAME, readAnonIdFrom, signAnonId } from "@/lib/anon-cookie";
import type { RunOwner } from "@/lib/anon-session";
import { isProduction } from "@/lib/runtime";

export type { RunOwner };
type Session = Awaited<ReturnType<typeof getSessionFor>>;

const sessions = new WeakMap<Request, Promise<Session>>();

/** The request's session (null signed out), one lookup per request. */
export function requestSession(req: Request): Promise<Session> {
  let s = sessions.get(req);
  if (!s) {
    s = getSessionFor(req.headers);
    sessions.set(req, s);
  }
  return s;
}

/** The signed-in user's id, or null. */
export async function requestUserId(req: Request): Promise<string | null> {
  return (await requestSession(req))?.user?.id ?? null;
}

/** True when the session belongs to an admin (isAdmin's rule). */
export async function requestIsAdmin(req: Request): Promise<boolean> {
  const s = await requestSession(req);
  return (s?.user as { role?: string } | undefined)?.role === "admin";
}

/** The run owner for a read or a write that mustn't mint: the user when
 *  signed in, else the guest cookie's id, else null (getRunOwner with
 *  `mint: false`). */
export async function requestRunOwner(req: Request): Promise<RunOwner | null> {
  const userId = await requestUserId(req);
  if (userId) return { kind: "user", id: userId };
  const anonId = readAnonIdFrom(req.headers);
  return anonId ? { kind: "anon", id: anonId } : null;
}

/** The run owner, minting a guest id when there is none (getRunOwner's
 *  default). `setCookie` is the Set-Cookie value to send with the answer
 *  when one was minted: the same attributes and order Next's cookie store
 *  writes (path, expires, max-age, secure in production, httpOnly, lax). */
export async function requestRunOwnerMinting(
  req: Request,
): Promise<{ owner: RunOwner; setCookie: string | null }> {
  const owner = await requestRunOwner(req);
  if (owner) return { owner, setCookie: null };
  const id = randomUUID();
  const value = `${id}.${signAnonId(id)}`;
  const expires = new Date(Date.now() + ANON_COOKIE_MAX_AGE_SEC * 1000).toUTCString();
  const attrs = [
    "Path=/",
    `Expires=${expires}`,
    `Max-Age=${ANON_COOKIE_MAX_AGE_SEC}`,
    ...(isProduction() ? ["Secure"] : []),
    "HttpOnly",
    "SameSite=lax",
  ];
  return {
    owner: { kind: "anon", id },
    setCookie: `${ANON_COOKIE_NAME}=${encodeURIComponent(value)}; ${attrs.join("; ")}`,
  };
}
