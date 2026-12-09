"use client";

import { useEffect, useState } from "react";
import { DAILY_DONE_EVENT, loadDailyDone } from "@/combine/storage";
import { localDayKey } from "@/combine/daily-window";

/**
 * True while today's daily hasn't been finished on this device (T-0428).
 * Drives the in-app "daily not played" dot. False during SSR and the first
 * client render so hydration matches, then re-checked on focus, on the
 * done event, on other tabs' storage writes, and once a minute (which also
 * catches the local-midnight rollover).
 */
export function useDailyPending(): boolean {
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const check = () => setPending(!loadDailyDone(localDayKey()));
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    check();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("storage", check);
    window.addEventListener(DAILY_DONE_EVENT, check);
    const t = window.setInterval(check, 60_000);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("storage", check);
      window.removeEventListener(DAILY_DONE_EVENT, check);
      window.clearInterval(t);
    };
  }, []);
  return pending;
}
