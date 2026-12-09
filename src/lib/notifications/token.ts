import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Signed unsubscribe links (T-0431). The signature covers the user id,
 * notification kind and channel, so a link can only turn off the one thing
 * it was sent about, for the one person it was sent to. Links don't expire:
 * an old email's unsubscribe link must keep working.
 */

function secret(): string | null {
  const s = process.env.NOTIFICATION_UNSUBSCRIBE_SECRET;
  return s && s.length >= 16 ? s : null;
}

function payload(userId: string, kind: string, channel: string): string {
  return `unsub:v1:${userId}:${kind}:${channel}`;
}

export function signUnsubscribe(
  userId: string,
  kind: string,
  channel: string,
  key: string | null = secret(),
): string | null {
  if (!key) return null;
  return createHmac("sha256", key).update(payload(userId, kind, channel)).digest("base64url");
}

export function verifyUnsubscribe(
  userId: string,
  kind: string,
  channel: string,
  sig: string,
  key: string | null = secret(),
): boolean {
  const expected = signUnsubscribe(userId, kind, channel, key);
  if (!expected || !sig) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface UnsubscribeParams {
  u: string;
  k: string;
  c: string;
  s: string;
}

/** Query string for an unsubscribe link, or null when no secret is set. */
export function unsubscribeQuery(userId: string, kind: string, channel: string): string | null {
  const s = signUnsubscribe(userId, kind, channel);
  if (!s) return null;
  return new URLSearchParams({ u: userId, k: kind, c: channel, s }).toString();
}
