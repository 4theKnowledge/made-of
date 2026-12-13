/**
 * In-memory token-bucket rate limiter.
 *
 * One `RateLimiter` instance per route, keyed by visitor identity. Visitor
 * identity is the edge's client IP header (`CF-Connecting-IP`, or `X-Real-IP`
 * under EDGE=railway, src/lib/edge.ts) when signed out, or the
 * user id when signed in (phase 4 wires this up). In dev we fall back to the
 * request's own `x-forwarded-for` so you can test by hitting from curl.
 *
 * The counters are process-local. That is fine for a single Railway web
 * service (CLAUDE.md says: single instance for now). If replicas are added,
 * move the bucket store to Postgres with the counters in a dedicated table.
 *
 * Framework-free (web `Request`/`Response` only) so the Next route handlers
 * and apps/server share it (T-0540). Each route's limiter lives in whichever
 * process serves that route, so moving a route never splits its counters.
 */

import { clientIpHeader } from "@/lib/edge";
import { isProduction } from "@/lib/runtime";

/** Anything with request headers: a web `Request`, a `NextRequest`. */
type HasHeaders = { headers: Headers };

export interface RateLimitConfig {
  /** Permits per window. */
  limit: number;
  /** Window length in milliseconds. */
  windowMs: number;
}

interface Bucket {
  /** Fractional tokens remaining. */
  tokens: number;
  /** Last refill timestamp (ms). */
  lastRefill: number;
}

export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly config: RateLimitConfig) {}

  /**
   * Attempt to consume one token. Returns:
   *   - { ok: true, remaining, resetMs } when permitted
   *   - { ok: false, remaining: 0, retryAfterMs, resetMs } when limited
   */
  take(key: string, now = Date.now()):
    | { ok: true; remaining: number; resetMs: number }
    | { ok: false; remaining: 0; retryAfterMs: number; resetMs: number } {
    const { limit, windowMs } = this.config;
    const refillRate = limit / windowMs; // tokens per ms
    let b = this.buckets.get(key);
    if (!b) {
      b = { tokens: limit, lastRefill: now };
      this.buckets.set(key, b);
    } else {
      const elapsed = now - b.lastRefill;
      if (elapsed > 0) {
        b.tokens = Math.min(limit, b.tokens + elapsed * refillRate);
        b.lastRefill = now;
      }
    }
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return {
        ok: true,
        remaining: Math.floor(b.tokens),
        resetMs: Math.ceil((limit - b.tokens) / refillRate),
      };
    }
    const needed = 1 - b.tokens;
    const retryAfterMs = Math.ceil(needed / refillRate);
    return {
      ok: false,
      remaining: 0,
      retryAfterMs,
      resetMs: retryAfterMs,
    };
  }

  /** For tests and admin: wipe all buckets. */
  reset() {
    this.buckets.clear();
  }

  size() {
    return this.buckets.size;
  }
}

/* ========================================================================
 * Pre-configured limiters, one per API surface.
 *
 * These are module-level singletons so the counters survive across requests
 * within one Node process.
 * ====================================================================== */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const limiters = {
  items: new RateLimiter({ limit: 60, windowMs: MINUTE }),
  evidence: new RateLimiter({ limit: 30, windowMs: MINUTE }),
  search: new RateLimiter({ limit: 30, windowMs: MINUTE }),
  pathPerUser: new RateLimiter({ limit: 10, windowMs: MINUTE }),
  pathAnonDaily: new RateLimiter({ limit: 5, windowMs: DAY }),
  everythingPerUser: new RateLimiter({ limit: 10, windowMs: MINUTE }),
  daily: new RateLimiter({ limit: 30, windowMs: MINUTE }),
  dailyMove: new RateLimiter({ limit: 120, windowMs: MINUTE }),
  dailyResult: new RateLimiter({ limit: 10, windowMs: MINUTE }),
  scratch: new RateLimiter({ limit: 120, windowMs: MINUTE }),
  reports: new RateLimiter({ limit: 10, windowMs: HOUR }),
  // Admin reset-today: destructive + rare. Cap at 2/min to catch
  // double-clicks and panicked retries without actually blocking a
  // deliberate second reset.
  adminResetDaily: new RateLimiter({ limit: 2, windowMs: MINUTE }),
  // Admin test emails (T-0444): real sends, so keep them few.
  adminEmailTest: new RateLimiter({ limit: 5, windowMs: MINUTE }),
  // Combine run write-path (/runs/[id]/checkpoint and /finish). A real
  // player pushes one batch every ~1.5s (useCombineRun flushMs) +
  // visibility flushes; 60/min covers a very active session with
  // headroom. Hostile clients that hammer get 429s before they can run
  // up DB cost. Keyed on runId so one run can't starve another on the
  // same IP.
  combineRun: new RateLimiter({ limit: 60, windowMs: MINUTE }),
  // The thin client's moves (T-0586): one request per tile placed, so
  // generous for fast play. Both buckets apply, keyed on owner + IP: a
  // burst of 20 a second, and 300 a minute.
  combineMoveBurst: new RateLimiter({ limit: 20, windowMs: 1000 }),
  combineMove: new RateLimiter({ limit: 300, windowMs: MINUTE }),
  // Notification settings, timezone sync and unsubscribe links (T-0429,
  // T-0431). Human-paced; 20/min absorbs double taps and mail-client
  // prefetches.
  notifications: new RateLimiter({ limit: 20, windowMs: MINUTE }),
  // New anonymous accounts per IP (T-0577, src/lib/anon-accounts.ts): 10 at
  // once, then 10 an hour. Enough for a household or a carrier's shared
  // address; a script minting accounts gets 429s.
  anonAccounts: new RateLimiter({ limit: 10, windowMs: HOUR }),
  // Sign-in codes by email (T-0577): per address, so nobody can flood an
  // inbox, and per IP, so nobody can walk a list of addresses. A mistyped
  // address or a slow inbox still has room to ask again.
  signInCodeEmail: new RateLimiter({ limit: 5, windowMs: 15 * MINUTE }),
  signInCodeIp: new RateLimiter({ limit: 20, windowMs: HOUR }),
  // Admin API tokens (T-0690, KB MCP in production), keyed `token:<id>`:
  // enough for an agent reading and filing at work pace, not for a runaway
  // loop. The impact report is a dry-run apply, so it has its own cap.
  adminToken: new RateLimiter({ limit: 120, windowMs: MINUTE }),
  adminTokenImpact: new RateLimiter({ limit: 6, windowMs: MINUTE }),
};

/** Reset every limiter — tests use this between runs. */
export function resetAllLimiters() {
  for (const l of Object.values(limiters)) l.reset();
}

/* ========================================================================
 * Request helpers.
 * ====================================================================== */

/** Visitor identity key for anonymous rate limits. */
export function visitorKey(req: HasHeaders): string {
  // Only the header the edge in front sets (T-0625): under EDGE=railway a
  // CF-Connecting-IP is client-forged and ignored.
  const ip = req.headers.get(clientIpHeader());
  if (ip) return `ip:${ip}`;
  // Dev fallback: trust the first x-forwarded-for. Never in production,
  // where it is client-controlled.
  if (isProduction()) return "ip:unknown";
  const xff = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (xff) return `ip:${xff}`;
  return "ip:unknown";
}

/** Wrap a route handler with a rate limit, returning 429 when exceeded. */
export async function withRateLimit<T>(
  _req: HasHeaders,
  limiter: RateLimiter,
  key: string,
  handler: () => Promise<T> | T,
): Promise<Response | T> {
  const result = limiter.take(key);
  if (!result.ok) {
    const retryS = Math.max(1, Math.ceil(result.retryAfterMs / 1000));
    return new Response(
      JSON.stringify({ error: "rate_limited", retryAfter: retryS }),
      {
        status: 429,
        headers: {
          "content-type": "application/json",
          "retry-after": String(retryS),
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": String(Math.ceil(result.resetMs / 1000)),
        },
      },
    );
  }
  const body = await handler();
  if (body instanceof Response) {
    body.headers.set("x-ratelimit-remaining", String(result.remaining));
    body.headers.set(
      "x-ratelimit-reset",
      String(Math.ceil(result.resetMs / 1000)),
    );
  }
  return body;
}
