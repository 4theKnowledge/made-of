"use client";

import { useEffect, useState } from "react";
import { DAILY_DONE_EVENT, loadDailyDone } from "@/combine/storage";
import { localDayKey } from "@/combine/daily-window";
import { useSession } from "@/lib/auth-client";

/** Days the server says this player finished (T-0446). Module scope so
 *  every hook on the page shares one answer. */
const serverFinished = new Set<string>();
/** One request per day at a time, shared by every hook on the page. */
const inFlight = new Map<string, Promise<void>>();

function askServer(day: string): Promise<void> {
  const running = inFlight.get(day);
  if (running) return running;
  const p = fetch(`/api/combine/daily/status?day=${day}`, { cache: "no-store" })
    .then((r) => (r.ok ? (r.json() as Promise<{ finished: boolean | null }>) : null))
    .then((j) => {
      if (j?.finished === true) serverFinished.add(day);
    })
    .catch(() => {})
    .finally(() => inFlight.delete(day));
  inFlight.set(day, p);
  return p;
}

/**
 * True while today's daily (the device's local date) hasn't been finished.
 * Drives the in-app "daily not played" dot (T-0428).
 *
 * Two sources:
 *   - This device's own record (`loadDailyDone`): instant, no network.
 *   - For signed-in players, the server (T-0446), so a daily finished on
 *     another device clears the dot here too. Asked on mount and when the
 *     tab comes back into view. It can only clear the dot, never add it, so
 *     a slow or failed request leaves the device answer in charge.
 *
 * False during SSR and the first client render so hydration matches, then
 * re-checked on focus, on the done event, on other tabs' storage writes,
 * and once a minute (which also catches the local-midnight rollover).
 */
export function useDailyPending(): boolean {
  const [pending, setPending] = useState(false);
  const { data: session } = useSession();
  const signedIn = !!session?.user?.id;
  useEffect(() => {
    let alive = true;
    const local = () => {
      const day = localDayKey();
      return { day, open: !loadDailyDone(day) && !serverFinished.has(day) };
    };
    const check = () => setPending(local().open);
    const checkWithServer = () => {
      const { day, open } = local();
      setPending(open);
      if (!open || !signedIn) return;
      void askServer(day).then(() => {
        if (alive) check();
      });
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") checkWithServer();
    };
    checkWithServer();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("storage", check);
    window.addEventListener(DAILY_DONE_EVENT, check);
    const t = window.setInterval(check, 60_000);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("storage", check);
      window.removeEventListener(DAILY_DONE_EVENT, check);
      window.clearInterval(t);
    };
  }, [signedIn]);
  return pending;
}
