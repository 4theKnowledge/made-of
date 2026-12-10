/**
 * The guest (`madeof_anon`) cookie's name, signing and parsing (T-0175),
 * framework free so apps/server can read it from a request's own headers
 * (T-0567). src/lib/anon-session.ts wraps these with Next's cookie store.
 *
 * The cookie value is `<uuid>.<base64url-hmac>`, HMAC-signed with
 * `COMBINE_SIGNING_SECRET`. Anything else is "no anon id".
 */

import { createHmac, timingSafeEqual } from "node:crypto";

export const ANON_COOKIE_NAME = "madeof_anon";
// One year — the anon id is long-lived by design (it's how guests resume
// across sessions). The HMAC lets us rotate secrets without invalidating
// every cookie at once if we ever need to (ship a rotation path that
// accepts both the old and new secret for a window).
export const ANON_COOKIE_MAX_AGE_SEC = 365 * 24 * 60 * 60;

/** The signing secret. Required at runtime; the app refuses to issue
 *  anon cookies without one so we never fall back to an unsigned id.
 *  Set this in production env; dev uses a well-known default via
 *  `.env.local`. */
function signingSecret(): string {
  const s = process.env.COMBINE_SIGNING_SECRET;
  if (!s || s.length < 16) {
    throw new Error(
      "COMBINE_SIGNING_SECRET must be set to a 16+ char value before anon sessions can be issued",
    );
  }
  return s;
}

export function signAnonId(id: string): string {
  const mac = createHmac("sha256", signingSecret()).update(id).digest();
  return mac.toString("base64url");
}

function verify(id: string, mac: string): boolean {
  try {
    const expected = Buffer.from(signAnonId(id), "base64url");
    const given = Buffer.from(mac, "base64url");
    if (expected.length !== given.length) return false;
    return timingSafeEqual(expected, given);
  } catch {
    return false;
  }
}

/** Parse a cookie value shaped `<uuid>.<base64url-hmac>`. Returns the
 *  uuid if the signature checks out, else null. */
export function parseAnonCookie(value: string | undefined): string | null {
  if (!value) return null;
  const dot = value.indexOf(".");
  if (dot < 0) return null;
  const id = value.slice(0, dot);
  const mac = value.slice(dot + 1);
  // Loose UUID shape check — the signature is the real guard, this just
  // keeps garbage out of logs if someone edits the cookie by hand.
  if (!/^[0-9a-f-]{32,36}$/i.test(id)) return null;
  if (!verify(id, mac)) return null;
  return id;
}

/** The request's anon id from its Cookie header, or null. Reads the last
 *  `madeof_anon` pair, URI-decoded, as Next's cookie store does (its
 *  parser fills a Map, so a repeated name keeps the last value). */
export function readAnonIdFrom(headers: Headers): string | null {
  let found: string | null = null;
  for (const part of (headers.get("cookie") ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0 || part.slice(0, eq).trim() !== ANON_COOKIE_NAME) continue;
    const raw = part.slice(eq + 1).trim();
    let value = raw;
    try {
      value = decodeURIComponent(raw);
    } catch {
      // Keep the raw value; parse rejects it if it isn't ours.
    }
    found = value;
  }
  return found == null ? null : parseAnonCookie(found);
}
