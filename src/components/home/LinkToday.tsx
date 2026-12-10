"use client";

import { useEffect, useState } from "react";
import { localDayKey } from "@made-of/core/combine/daily-window";
import { cap } from "@made-of/core/taxonomy";
import { MiniTile, type Mini } from "./ModeVisual";

/** One open day's Link puzzle, as the home card shows it. Start, goal and
 *  par are already public (they're in the share text); the path is not. */
export interface LinkTodayDay {
  number: number;
  par: number;
  start: Mini;
  goal: Mini;
}

export type LinkTodayDays = Record<string, LinkTodayDay>;

/**
 * The day this browser calls today (T-0470 local-midnight dailies). The
 * server renders with its UTC day; after mount we switch to the local key
 * when the server sent one for it.
 */
function usePickedDay(days: LinkTodayDays, fallback: string): LinkTodayDay | null {
  const [day, setDay] = useState(fallback);
  useEffect(() => {
    const local = localDayKey();
    if (days[local]) setDay(local);
  }, [days]);
  return days[day] ?? null;
}

/** Start ⋯ goal tiles for the Link mode card. */
export function LinkTodayVisual({
  days,
  fallback,
}: {
  days: LinkTodayDays;
  fallback: string;
}) {
  const p = usePickedDay(days, fallback);
  if (!p) return null;
  return (
    <div className="modeViz modeViz-link" aria-hidden="true">
      <MiniTile item={p.start} />
      <span className="modeViz-dots">
        <i />
        <i />
        <i />
      </span>
      <MiniTile item={p.goal} />
    </div>
  );
}

/** "Today: Sand → Smartphone · par 6" line under the Link card's blurb. */
export function LinkTodayLine({
  days,
  fallback,
}: {
  days: LinkTodayDays;
  fallback: string;
}) {
  const p = usePickedDay(days, fallback);
  if (!p) return null;
  return (
    <p className="modeCard-today">
      <span className="modeCard-todayLabel">Link #{p.number}</span>{" "}
      <strong>{cap(p.start.name)}</strong> → <strong>{cap(p.goal.name)}</strong>
      <span className="modeCard-todayPar"> · par {p.par}</span>
    </p>
  );
}
