import { headers } from "next/headers";
import { isAnonymousUser } from "./anon-accounts";
import { getSessionFor } from "./request-session";

/** The session for the current Next request: the website's pages. Outside
 *  Next (apps/server), use getSessionFor(req.headers) from ./request-session.
 *
 *  An anonymous account (T-0577, only while ANON_ACCOUNTS_ENABLED=1) reads
 *  as signed out here: the website still offers it sign-in, and signing in
 *  merges it (src/lib/account-merge.ts). The API routes see it as the
 *  account it is. */
export async function getSession() {
  const session = await getSessionFor(await headers());
  return session && !isAnonymousUser(session.user) ? session : null;
}

export async function requireUser() {
  const s = await getSession();
  if (!s) throw new Error("unauthorized");
  return s.user;
}

/** True if the current session belongs to an admin. Falls back to false on
 *  anonymous or non-admin sessions — callers decide the response code. */
export async function isAdmin(): Promise<boolean> {
  const s = await getSession();
  return (s?.user as { role?: string } | undefined)?.role === "admin";
}
