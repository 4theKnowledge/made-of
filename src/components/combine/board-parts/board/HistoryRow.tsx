import React from "react";
import type { GameState } from "@/combine/engine";
import type { ThemeBundle } from "@/combine/types";
import type { Fx } from "@/components/combine/board-parts/types";
import { Shelf } from "@/components/combine/board-parts/board/Shelf";

/**
 * Row below the ChapterBar: one full-width strip of the run's history.
 * In history modes (daily, endless) it shows everything the run has had,
 * made or dealt, and its tally opens the history sheet (T-0394). The daily
 * find list used to sit beside it but duplicated the daily bar above.
 */
export function HistoryRow({
  state,
  bundle,
  fx,
  newUnlocks,
  onInfo,
  onOpenHistory,
}: {
  state: GameState;
  bundle: ThemeBundle;
  fx: Fx;
  newUnlocks?: ReadonlySet<string>;
  onInfo: (id: string) => void;
  onOpenHistory: () => void;
}) {
  return (
    <Shelf
      state={state}
      bundle={bundle}
      fx={fx}
      newUnlocks={newUnlocks}
      onInfo={onInfo}
      onOpenHistory={onOpenHistory}
    />
  );
}
