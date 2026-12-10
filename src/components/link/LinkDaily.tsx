"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { localDayKey, msUntilLocalMidnight } from "@made-of/core/combine/daily-window";
import { utcDayKey } from "@made-of/core/combine/daily-window";
import type { ExploreView } from "@made-of/core/explore/types";
import { LinkBoard } from "./LinkBoard";
import { track } from "@/lib/analytics/track";
import type { DailyPuzzle } from "@made-of/core/link/types";

/** One open day's Link daily, as the page ships it to the browser. */
export interface LinkDayPayload {
  puzzle: DailyPuzzle;
  initialView: ExploreView;
  exploreHref: string;
}

/**
 * Picks the player's own day from the open days the server sent
 * (local-midnight dailies, T-0470), and moves to the next puzzle when the
 * player's midnight passes. The server only knows which days are open, so
 * nothing renders until the browser has picked one.
 */
export function LinkDaily({ dailies }: { dailies: Record<string, LinkDayPayload> }) {
  const router = useRouter();
  const [day, setDay] = useState<string | null>(null);

  // Arrived from a reminder or another nudge (T-0478).
  useEffect(() => {
    const src = new URLSearchParams(window.location.search).get("src");
    if (!src) return;
    track({
      name: "link_daily_deeplink",
      properties: { src: src === "email" || src === "push" || src === "inapp" ? src : "other" },
    });
  }, []);

  useEffect(() => {
    const pick = () => {
      const local = localDayKey();
      setDay(dailies[local] ? local : dailies[utcDayKey()] ? utcDayKey() : Object.keys(dailies)[0] ?? null);
    };
    pick();
    // At local midnight the next day may not be in this page yet: refresh
    // so the server sends the newly open days.
    const t = window.setTimeout(() => router.refresh(), msUntilLocalMidnight() + 1000);
    // A tab left open overnight wakes up on the old day: re-pick on focus.
    const onVisible = () => {
      if (document.visibilityState === "visible" && localDayKey() !== day) router.refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [dailies, router, day]);

  const entry = day ? dailies[day] : null;
  if (!entry) {
    return day === null ? (
      <section className="pbar lkplaceholder" aria-busy="true" aria-label="Loading today’s Link" />
    ) : (
      <section className="panel">
        <h3>Today’s Link isn’t ready.</h3>
        <p className="msg">Try again in a minute.</p>
      </section>
    );
  }
  // Keyed by day so a new day starts a fresh board.
  return <LinkBoard key={day} puzzle={entry.puzzle} initialView={entry.initialView} />;
}
