/**
 * Client/server run-state comparison (T-0411).
 *
 * The board plays a run locally and streams actions to the server, which
 * replays them against its own stored state. The two only stay in step if
 * they started from the same state at the same event count. A resume that
 * hydrates from localStorage can break that silently: if the local save is
 * ahead of (or otherwise different from) the server's stored state, later
 * actions replay on a different board with matching event counts, so no
 * 409 fires. The player then sees one game and the leaderboard records
 * another.
 *
 * `runStateDiverged` is the check the board runs when it receives the
 * server's state (resume, finish) to decide whether to adopt it. It looks
 * only at fields that are play- or score-relevant; client-only fields
 * (`newBest`, `debug`, `lastSnapshot`, fx bookkeeping) are ignored.
 */

import type { GameState } from "./engine";

type Comparable = Pick<
  GameState,
  | "moves"
  | "score"
  | "made"
  | "rng"
  | "board"
  | "tray"
  | "hold"
  | "found"
  | "manifestFound"
  | "bonusFound"
  | "coreTurns"
  | "over"
>;

function fingerprint(s: Comparable): string {
  return JSON.stringify([
    s.moves,
    s.score,
    s.made,
    s.rng,
    s.board,
    s.tray,
    s.hold,
    s.found,
    s.manifestFound ?? [],
    s.bonusFound ?? [],
    s.coreTurns ?? null,
    s.over,
  ]);
}

/** True when `a` and `b` describe different positions in the run. */
export function runStateDiverged(a: Comparable, b: Comparable): boolean {
  return fingerprint(a) !== fingerprint(b);
}
