"use client";

import { createDailyPendingHook } from "@/components/combine/useDailyPending";

/** Fired by LinkBoard when today's daily is solved or given up. */
export const LINK_DONE_EVENT = "madeof:link-done";

/** Where LinkBoard keeps a daily's game on this device. */
export const linkDailyStorageKey = (day: string) => `madeof:daily:${day}`;

/** True while today's Link daily isn't finished (T-0477): the Link twin of
 *  Combine's daily dot. A give-up counts as finished. */
export const useLinkDailyPending = createDailyPendingHook({
  localDone: (day) => {
    try {
      const raw = localStorage.getItem(linkDailyStorageKey(day));
      return raw ? (JSON.parse(raw) as { done?: boolean }).done === true : false;
    } catch {
      return false;
    }
  },
  statusUrl: (day) => `/api/link/daily/status?day=${day}`,
  serverDone: (j) => (j as { result?: unknown }).result != null,
  doneEvent: LINK_DONE_EVENT,
});
