"use client";

import { useEffect, useState } from "react";
import { DAILY_DONE_EVENT, loadDailyDone } from "@/combine/storage";
import { localDayKey } from "@made-of/core/combine/daily-window";
import { useSession } from "@/lib/auth-client";

type PendingSource = {
  /** This device's own record for a day: instant, no network. */
  localDone: (day: string) => boolean;
  /** Server status URL for a day; reply parsed by `serverDone`. */
  statusUrl: (day: string) => string;
  serverDone: (body: unknown) => boolean;
  /** Window event fired when this device finishes the daily. */
  doneEvent: string;
};

/**
 * Builds a "today's daily isn't finished yet" hook for one game (T-0428,
 * T-0446; generalised for Link in T-0477).
 *
 *   - This device's own record: instant, no network.
 *   - For signed-in players, the server, so a daily finished on another
 *     device clears the dot here too. Asked on mount and when the tab comes
 *     back into view. It can only clear the dot, never add it, so a slow or
 *     failed request leaves the device answer in charge.
 *
 * False during SSR and the first client render so hydration matches, then
 * re-checked on focus, on the done event, on other tabs' storage writes,
 * and once a minute (which also catches the local-midnight rollover).
 */
export function createDailyPendingHook(src: PendingSource): () => boolean {
  // Module scope so every hook on the page shares one answer, and one
  // request per day at a time.
  const serverFinished = new Set<string>();
  const inFlight = new Map<string, Promise<void>>();
  const askServer = (day: string): Promise<void> => {
    const running = inFlight.get(day);
    if (running) return running;
    const p = fetch(src.statusUrl(day), { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<unknown>) : null))
      .then((j) => {
        if (j != null && src.serverDone(j)) serverFinished.add(day);
      })
      .catch(() => {})
      .finally(() => inFlight.delete(day));
    inFlight.set(day, p);
    return p;
  };

  return function useDailyPendingFor(): boolean {
    const [pending, setPending] = useState(false);
    const { data: session } = useSession();
    const signedIn = !!session?.user?.id;
    useEffect(() => {
      let alive = true;
      const local = () => {
        const day = localDayKey();
        return { day, open: !src.localDone(day) && !serverFinished.has(day) };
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
      window.addEventListener(src.doneEvent, check);
      const t = window.setInterval(check, 60_000);
      return () => {
        alive = false;
        document.removeEventListener("visibilitychange", onVisible);
        window.removeEventListener("storage", check);
        window.removeEventListener(src.doneEvent, check);
        window.clearInterval(t);
      };
    }, [signedIn]);
    return pending;
  };
}

/** True while today's Combine daily (the device's local date) isn't done.
 *  Drives the in-app "daily not played" dot (T-0428). */
export const useDailyPending = createDailyPendingHook({
  localDone: (day) => loadDailyDone(day) != null,
  statusUrl: (day) => `/api/combine/daily/status?day=${day}`,
  serverDone: (j) => (j as { finished?: boolean | null }).finished === true,
  doneEvent: DAILY_DONE_EVENT,
});
