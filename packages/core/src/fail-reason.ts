/**
 * Why a request failed, in words a player can act on (T-0715). Every
 * failure used to read "Couldn't reach the server", including a session the
 * server refused (T-0714), which sent everyone looking at their signal.
 *
 * Pure: the callers hand over whatever their API layer threw. Anything with
 * a numeric `status` counts (the app's ApiError, CombineApiError and
 * LinkApiError all have one); status 0, a TypeError (fetch's network
 * failure) or an AbortError (a timeout) mean the request got no answer.
 * A timeout is its own reason (T-0783): a slow server is not a bad signal.
 */

export type FailReason = "offline" | "timeout" | "signed-out" | "busy" | "server" | "other";

/** The HTTP status a thrown value carries: 0 for no answer, null if unknown. */
export function failStatus(e: unknown): number | null {
  if (e && typeof e === "object") {
    const status = (e as { status?: unknown }).status;
    if (typeof status === "number") return status;
    const name = (e as { name?: unknown }).name;
    if (name === "TypeError" || name === "AbortError" || name === "TimeoutError") return 0;
  }
  return null;
}

/** True when the request was given up on for taking too long. */
function timedOut(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const { name, timedOut: flag } = e as { name?: unknown; timedOut?: unknown };
  return flag === true || name === "AbortError" || name === "TimeoutError";
}

export function failReason(e: unknown): FailReason {
  if (timedOut(e)) return "timeout";
  const status = failStatus(e);
  if (status === 0) return "offline";
  if (status === 401) return "signed-out";
  if (status === 429) return "busy";
  if (status != null && status >= 500) return "server";
  return "other";
}

export interface FailTextOptions {
  /** What didn't happen, as a sentence: "That move didn't happen." */
  lead?: string;
  /** How to try again: a tap ("try") or a pull to refresh ("pull"). */
  retry?: "try" | "pull";
}

const RETRY = { try: "Try again.", pull: "Pull down to try again." } as const;

/** The message for a failed request: what didn't happen, why, what to do. */
export function failText(e: unknown, opts: FailTextOptions = {}): string {
  const retry = RETRY[opts.retry ?? "try"];
  const why = reasonText(failReason(e), failStatus(e), retry);
  return opts.lead ? `${opts.lead} ${why}` : why;
}

function reasonText(reason: FailReason, status: number | null, retry: string): string {
  switch (reason) {
    case "offline":
      return `No connection to Made Of. Check your signal or Wi-Fi, then ${lower(retry)}`;
    case "timeout":
      return `Made Of is taking too long to answer. Wait a moment, then ${lower(retry)}`;
    case "signed-out":
      return "You’re signed out on this device. Sign in to carry on.";
    case "busy":
      return "Too many requests at once. Wait a few seconds, then try again.";
    case "server":
      return `Made Of had a problem on its side. ${retry}`;
    default:
      return status != null ? `Something went wrong (error ${status}). ${retry}` : `Something went wrong. ${retry}`;
  }
}

/** The thrown error itself, for a small print line under the message
 *  (T-0783): what failed when the reason can't say. Null for HTTP errors. */
export function failDetail(e: unknown): string | null {
  if (!(e instanceof Error) || typeof (e as { status?: unknown }).status === "number") return null;
  const text = e.message ? `${e.name}: ${e.message}` : e.name;
  return text.length > 140 ? `${text.slice(0, 139)}…` : text;
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
