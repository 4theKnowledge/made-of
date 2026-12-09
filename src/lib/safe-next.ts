/**
 * Validate a post-sign-in destination (T-0448). Only same-site paths are
 * allowed, so `?next=` can't be used as an open redirect: it must start
 * with a single "/" and contain no backslash or control characters
 * ("//evil.example" and "/\evil.example" are protocol-relative to some
 * browsers). Anything else falls back.
 */
export function safeNext(raw: string | null | undefined, fallback = "/account"): string {
  if (!raw || raw.length > 512) return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//")) return fallback;
  if (/[\\\u0000-\u001f]/.test(raw)) return fallback;
  return raw;
}
