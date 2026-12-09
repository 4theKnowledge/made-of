"use client";

import { useEffect } from "react";
import { useSession } from "@/lib/auth-client";

const KEY = "madeof:tz";

/**
 * Sends the browser's IANA timezone to the server when a signed-in player's
 * zone changes, so daily reminders arrive at a sensible local time
 * (T-0429). Mounted once in the root layout so it runs on every page,
 * Combine included (T-0443), and re-checks when the tab comes back into
 * view, which catches a zone change while a tab stayed open. Remembers the
 * last value sent per user in localStorage, so this is one small POST per
 * user per device, plus one after travel. Renders nothing.
 */
export function TimezoneSync() {
  const { data: session } = useSession();
  const userId = session?.user?.id;
  useEffect(() => {
    if (!userId) return;
    let inFlight: string | null = null;
    const sync = () => {
      let tz: string;
      try {
        tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      } catch {
        return;
      }
      if (!tz) return;
      const marker = `${userId}|${tz}`;
      try {
        if (window.localStorage.getItem(KEY) === marker) return;
      } catch {
        // Storage blocked: still sync, just without the memo.
      }
      if (inFlight === marker) return;
      inFlight = marker;
      void fetch("/api/account/timezone", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ timezone: tz }),
      })
        .then((r) => {
          if (r.ok) window.localStorage.setItem(KEY, marker);
        })
        .catch(() => {})
        .finally(() => {
          inFlight = null;
        });
    };
    sync();
    const onVisible = () => {
      if (document.visibilityState === "visible") sync();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [userId]);
  return null;
}
