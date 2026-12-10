"use client";

/**
 * The Combine daily's intro (T-0582), the start sheet shown before a fresh
 * daily: the day's number and date, the goal in one line, how it's scored,
 * the player's streak and yesterday's result (signed in), then Start. It
 * keeps the Link result sheet's look (`.cbresult` kicker, headline, `.cb3`
 * cells, button row).
 *
 * Never shows the core or bonus items, or anything that hints at them:
 * they appear on the board after Start. If the server says today is
 * already finished (on another device), it shows that result and Share
 * instead of Start.
 */

import { useEffect, useState } from "react";
import {
  DAILY_INTRO_PLAYED,
  DAILY_INTRO_SCORING,
  dailyIntroCells,
  dailyIntroGoal,
  dailyIntroKicker,
  dailyPlayedCells,
  dailyResultLine,
  recordShareSummary,
  type DailyIntroRecord,
  type IntroCell,
} from "@made-of/core/combine/daily-intro";
import { dailyShare, type SharePayload } from "@made-of/core/combine/share";
import { ButtonGroup } from "@/components/common/ButtonGroup";
import { ResponsiveSheet } from "@/components/common/ResponsiveSheet";
import { NextDailyCountdown } from "../NextDailyCountdown";

export function DailyIntro({
  day,
  coreSize,
  signedIn,
  onStart,
  onNotReady,
  onShare,
  onHelp,
}: {
  day: string;
  /** How many core items the day's list has (a count, never the items). */
  coreSize: number;
  signedIn: boolean;
  onStart: () => void;
  onNotReady: () => void;
  onShare: (payload: SharePayload) => void;
  onHelp: () => void;
}) {
  const record = useDailyRecord(day, signedIn);
  const today = record?.today ?? null;
  return (
    <ResponsiveSheet
      open
      // Commitment gate: scrim click is disabled so a stray tap can't skip
      // the player past the intro (and silently start their clock). The
      // board behind the scrim is the shimmer skeleton, so the tray can't
      // be peeked at before committing.
      onDismiss={today ? onNotReady : onStart}
      dismissOnScrim={false}
      ariaLabel="Start today's daily"
      className="cbresult cbstartdaily"
    >
      <span className="k">
        {dailyIntroKicker(day)}
      </span>
      {today ? (
        <>
          <b className="big">{DAILY_INTRO_PLAYED}</b>
          <span className="sub">{dailyResultLine(today)} A new one opens at midnight.</span>
          <Cells cells={dailyPlayedCells(today)} />
          <NextDailyCountdown />
          <ButtonGroup>
            <button type="button" className="cbh" onClick={() => onShare(dailyShare(recordShareSummary(day, today)))}>
              Share
            </button>
            <button type="button" className="cbh on" onClick={onNotReady}>
              Play endless
            </button>
          </ButtonGroup>
        </>
      ) : (
        <>
          <b className="big">{dailyIntroGoal(coreSize)}</b>
          <span className="sub">{DAILY_INTRO_SCORING}</span>
          {record ? <Cells cells={dailyIntroCells(record)} /> : null}
          <ButtonGroup>
            <button type="button" className="cbh" onClick={onNotReady}>
              Not ready
            </button>
            <button type="button" className="cbh on" onClick={onStart}>
              Start
            </button>
          </ButtonGroup>
          <button type="button" className="cbstartdaily-help" onClick={onHelp}>
            How to play
          </button>
        </>
      )}
    </ResponsiveSheet>
  );
}

function Cells({ cells }: { cells: IntroCell[] }) {
  return (
    <div className="cb3">
      {cells.map((c) => (
        <div key={c.label}>
          <b>{c.big}</b>
          <span>{c.label}</span>
        </div>
      ))}
    </div>
  );
}

/** The signed-in player's streak and results around `day`; null signed out
 *  or until it loads (the intro works without it). */
function useDailyRecord(day: string, signedIn: boolean): DailyIntroRecord | null {
  const [record, setRecord] = useState<DailyIntroRecord | null>(null);
  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/combine/daily/status?day=${encodeURIComponent(day)}`, { cache: "no-store" });
        if (!res.ok) return;
        const body = (await res.json()) as { record?: DailyIntroRecord | null };
        if (!cancelled) setRecord(body.record ?? null);
      } catch {
        /* the intro stands without it */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [day, signedIn]);
  return record;
}
