"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ResponsiveSheet } from "@/components/common/ResponsiveSheet";
import { ButtonGroup } from "@/components/common/ButtonGroup";
import { NextDailyCountdown } from "@/components/combine/board-parts/NextDailyCountdown";
import { formatDuration } from "@/lib/duration";
import { useSession } from "@/lib/auth-client";
import type { MoveDelta } from "@made-of/core/link/types";

/**
 * End-of-puzzle sheet for Link (T-0475), built from the same parts as
 * Combine's results card (GameOverCard): headline, rank row, three stats,
 * the move squares, next-daily countdown and actions. GameOverCard itself
 * is tied to Combine's game state, so this reuses its classes, not the
 * component.
 */
export function LinkResultSheet({
  open,
  onClose,
  day,
  number,
  start,
  goal,
  moves,
  par,
  hints,
  durationMs,
  squares,
  saved,
  ranked,
  onShare,
  shareStatus,
}: {
  open: boolean;
  onClose: () => void;
  /** Daily day key; null in free play. */
  day: string | null;
  number: number;
  start: string;
  goal: string;
  moves: number;
  par: number;
  hints: number;
  durationMs: number | null;
  squares: MoveDelta[];
  /** The server has recorded this result (signed-in daily). */
  saved: boolean;
  /** False when the saved result is off the leaderboard: some moves were
   *  made signed out, so the server couldn't count them (T-0508). */
  ranked: boolean;
  onShare: () => void;
  shareStatus: string;
}) {
  const { data: session } = useSession();
  const handle = (session?.user as { handle?: string | null } | undefined)?.handle ?? null;
  const [rank, setRank] = useState<{ position: number; total: number } | null>(null);

  // Rank among today's finishers, once the result is saved.
  useEffect(() => {
    if (!open || !day || !saved || !ranked || !handle) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/link/daily/leaderboard?day=${day}`, { cache: "no-store" });
        if (!res.ok) return;
        const body = (await res.json()) as { rows: Array<{ handle: string | null }> };
        const i = body.rows.findIndex((r) => r.handle === handle);
        if (!cancelled && i >= 0) setRank({ position: i + 1, total: body.rows.length });
      } catch {
        /* rank is a nice-to-have */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, day, saved, ranked, handle]);

  const over = moves - par;
  const verdict =
    over <= 0
      ? hints > 0
        ? "Par, with a little help."
        : "Perfect. You matched par."
      : over <= 2
        ? "Nicely done."
        : "You got there.";

  return (
    <ResponsiveSheet open={open} onDismiss={onClose} ariaLabel="Link result" className="cbresult lkresult">
      <button type="button" className="cbx" aria-label="Close" onClick={onClose}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
      <span className="k">{day ? `Daily Link #${number} · ${day}` : "Link · Free play"}</span>
      <b className="big">{verdict}</b>
      <span className="sub">
        {cap(start)} to {goal} in {moves} {moves === 1 ? "move" : "moves"}.
      </span>
      {day ? (
        session && saved && !ranked ? (
          <Link className="cbrankrow" href="/leaderboard?game=link" aria-label="Open today's Link leaderboard">
            <b className="cbrankrow-pos">—</b>
            <span className="cbrankrow-label">unranked: played signed out</span>
            <span className="cbrankrow-chev" aria-hidden="true">
              ›
            </span>
          </Link>
        ) : session ? (
          <Link className="cbrankrow" href="/leaderboard?game=link" aria-label="Open today's Link leaderboard">
            <b className="cbrankrow-pos">{rank ? `#${rank.position}` : saved ? "…" : "—"}</b>
            <span className="cbrankrow-label">
              {rank ? `of ${rank.total} today` : saved ? "ranking" : "saving result"}
            </span>
            <span className="cbrankrow-chev" aria-hidden="true">
              ›
            </span>
          </Link>
        ) : (
          <Link className="cbrankrow" href="/sign-in?next=%2Flink">
            <b className="cbrankrow-pos">Sign in</b>
            <span className="cbrankrow-label">to save it and rank from tomorrow</span>
            <span className="cbrankrow-chev" aria-hidden="true">
              ›
            </span>
          </Link>
        )
      ) : null}
      <div className="cb3">
        <div>
          <b>
            {moves}
            <span className="lkres-par"> / {par}</span>
          </b>
          <span>moves / par</span>
        </div>
        <div>
          <b>{hints}</b>
          <span>{hints === 1 ? "hint" : "hints"}</span>
        </div>
        <div>
          <b>{durationMs != null ? formatDuration(durationMs) : "—"}</b>
          <span>time</span>
        </div>
      </div>
      {squares.length > 0 ? (
        <div
          className="squares lkres-squares"
          aria-label="Green: got closer. Yellow: same distance. Red: moved away."
        >
          {squares.map((d, i) => (
            <i key={i} className={`sq ${d === "closer" ? "g" : d === "same" ? "y" : "r"}`} />
          ))}
        </div>
      ) : null}
      {day ? <NextDailyCountdown prefix="Next Link in" /> : null}
      <ButtonGroup>
        <button type="button" className="cbh" onClick={onShare}>
          Share
        </button>
        {day ? (
          <Link className="cbh" href="/combine?m=daily">
            Play Combine’s daily
          </Link>
        ) : (
          <Link className="cbh" href="/link">
            Play today’s Link
          </Link>
        )}
      </ButtonGroup>
      {shareStatus ? (
        <p className="sub lkres-status" role="status">
          {shareStatus}
        </p>
      ) : null}
    </ResponsiveSheet>
  );
}

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
