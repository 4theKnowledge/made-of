import React from "react";
import type { GameState } from "@/combine/engine";

/** The history clock (the old history strip's icon). */
const HISTORY_ICON = "M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 7v5l3 2";

/**
 * History, in the row under the board (T-0596): how many things this run
 * has had, and a tap opens the History sheet. Browsing is just looking;
 * pulling something back is the Pull helper. Replaces the history strip
 * that sat above the board.
 */
export function HistoryButton({ state, onOpen }: { state: GameState; onOpen: () => void }) {
  const n = state.history.length;
  const made = state.found.length;
  return (
    <div className="cbhistwrap" data-tour="history">
      <button
        type="button"
        className={`cbh cbhistbtn${n === 0 ? " none" : ""}`}
        aria-label={`History: ${n} item${n === 1 ? "" : "s"}, ${made} made. Open your history`}
        onClick={onOpen}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d={HISTORY_ICON} />
        </svg>
        <span className="lbl">History</span>
        <b>{n}</b>
      </button>
    </div>
  );
}
