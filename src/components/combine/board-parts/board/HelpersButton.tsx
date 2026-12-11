import React from "react";
import { WIPE_UNLOCK_CHAPTER, canWipe, hasHistory, type GameState } from "@/combine/engine";
import { ResponsiveSheet } from "@/components/common/ResponsiveSheet";

export type HelperKey =
  | "hint"
  | "swap"
  | "clear"
  | "move"
  | "shore"
  | "pluck"
  | "pull"
  | "wipe"
  | "undo";

export function HelpersButton({
  state,
  helpersOpen,
  clearMode,
  moveMode,
  shoreMode,
  pluckMode,
  pullable = true,
  onToggleHelpers,
  onHelper,
  guide = null,
}: {
  state: GameState;
  helpersOpen: boolean;
  clearMode: boolean;
  moveMode: boolean;
  shoreMode: boolean;
  pluckMode: boolean;
  /** Something in the history can be pulled (not finished, not a tool in
   *  play): Pull opens History to pick from (T-0596). */
  pullable?: boolean;
  onToggleHelpers: () => void;
  onHelper: (which: HelperKey) => void;
  /** Tutorial: mark this helper and lock the rest. */
  guide?: HelperKey | null;
}) {
  const row = (k: HelperKey) =>
    `menurow${guide ? (guide === k ? " cbguide" : " cblocked") : ""}`;
  // Bring the guided row into view: the tutorial caps sheet height, so it
  // can sit below the fold.
  React.useEffect(() => {
    if (!helpersOpen || !guide) return;
    const t = window.setTimeout(() => {
      document
        .querySelector(".cbhelpmenu .menurow.cbguide")
        ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }, 200);
    return () => window.clearTimeout(t);
  }, [helpersOpen, guide]);
  const canUndo = state.undos > 0 && state.lastSnapshot != null;
  const wipeUnlocked = state.chapter >= WIPE_UNLOCK_CHAPTER;
  const wipeReady = canWipe(state);
  const holdFull = !state.hold.some((v) => v == null);
  const boardEmpty = !state.board.some((v) => v != null);
  const historyOn = hasHistory(state.mode);
  const helpersLeft =
    state.swaps +
    state.clears +
    state.hints +
    state.mv +
    state.shore +
    state.pluck +
    (historyOn ? state.pulls : 0) +
    (wipeReady ? 1 : 0) +
    (canUndo ? 1 : 0);
  const modeActive = clearMode || moveMode || shoreMode || pluckMode;
  return (
    <div className="cbhelpwrap" data-tour="helpers">
      <button
        className={`cbh cbhelpbtn${modeActive ? " on" : ""}${helpersOpen ? " open" : ""}`}
        id="cbHelp"
        type="button"
        aria-haspopup="menu"
        aria-expanded={helpersOpen}
        aria-label={modeActive ? "Cancel" : "Helpers"}
        onClick={onToggleHelpers}
        disabled={state.over || (!modeActive && helpersLeft === 0)}
      >
        {modeActive ? (
          <>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
            <span className="lbl">Cancel</span>
          </>
        ) : (
          <>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3 9h18v11H3zM8 9V5h8v4M3 13h18M11 12v3h2v-3" />
            </svg>
            <span className="lbl">Helpers</span>
            <b>{helpersLeft}</b>
          </>
        )}
      </button>
      <ResponsiveSheet
        open={helpersOpen && !state.over}
        onDismiss={onToggleHelpers}
        ariaLabel="Helpers"
        className="cbhelpmenu"
      >
        <span className="k cbhelptitle">Helpers</span>
        <div className="menugroup menugroup--compact">
          <button
            type="button"
            className={row("hint")}
            onClick={() => onHelper("hint")}
            disabled={state.hints === 0}
            aria-label={`Hint: show one new combo, ${state.hints} left`}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z" />
            </svg>
            <span className="nm">
              <b className="t">Hint</b>
              <em>
                Point out a combo, new ones first. If nothing fits, it teaches a recipe.
              </em>
            </span>
            <b className="c">{state.hints}</b>
          </button>
          <button
            type="button"
            className={row("move")}
            onClick={() => onHelper("move")}
            disabled={state.mv === 0}
            aria-label={`Move a tile on the board, ${state.mv} left`}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3" />
            </svg>
            <span className="nm">
              <b className="t">Move</b>
              <em>
                Pick up a tile on the board and put it somewhere else. Not a turn.
              </em>
            </span>
            <b className="c">{state.mv}</b>
          </button>
          <button
            type="button"
            className={row("swap")}
            onClick={() => onHelper("swap")}
            disabled={state.swaps === 0}
            aria-label={`Swap the tray, ${state.swaps} left`}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M7 7h11l-3-3M17 17H6l3 3" />
            </svg>
            <span className="nm">
              <b className="t">Swap</b>
              <em>Trade your three tiles for three new ones</em>
            </span>
            <b className="c">{state.swaps}</b>
          </button>
          <button
            type="button"
            className={row("clear")}
            onClick={() => onHelper("clear")}
            disabled={state.clears === 0}
            aria-label={`Clear a tile, ${state.clears} left`}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M14 6l4 4M12 8l6-6 4 4-6 6M13 11 4 20" />
            </svg>
            <span className="nm">
              <b className="t">Clear</b>
              <em>Remove one tile from the board</em>
            </span>
            <b className="c">{state.clears}</b>
          </button>
          <button
            type="button"
            className={row("shore")}
            onClick={() => onHelper("shore")}
            disabled={state.shore === 0}
            aria-label={`Shore up a crumbling tile, ${state.shore} left`}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 20h16M6 20V11l6-6 6 6v9M9 20v-6h6v6" />
            </svg>
            <span className="nm">
              <b className="t">Shore</b>
              <em>
                Anchor a crumbling tile — it won&apos;t crumble again.
              </em>
            </span>
            <b className="c">{state.shore}</b>
          </button>
          <button
            type="button"
            className={row("pluck")}
            onClick={() => onHelper("pluck")}
            disabled={state.pluck === 0 || holdFull || boardEmpty}
            aria-label={
              state.pluck === 0
                ? "Stash used"
                : holdFull
                  ? "Stash unavailable — hold is full"
                  : boardEmpty
                    ? "Stash unavailable — board is empty"
                    : `Stash a tile into hold, ${state.pluck} left`
            }
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 3v10M9 10l3 3 3-3M5 15v5h14v-5" />
            </svg>
            {/* "Stash" to players (T-0596); the engine's action stays pluck-hold. */}
            <span className="nm">
              <b className="t">Stash</b>
              <em>Lift a tile off the board into your hold. Not a turn.</em>
            </span>
            <b className="c">{state.pluck}</b>
          </button>
          {historyOn && (
            <button
              type="button"
              className={row("pull")}
              onClick={() => onHelper("pull")}
              disabled={state.pulls === 0 || holdFull || !pullable}
              aria-label={
                state.pulls === 0
                  ? "Pull used"
                  : holdFull
                    ? "Pull unavailable — hold is full"
                    : !pullable
                      ? "Pull unavailable — nothing in your history can be pulled"
                      : `Pull something you've had into hold, ${state.pulls} left`
              }
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 4h16v6H4zM8 10v4h8v-4M12 14v6M9 17l3 3 3-3" />
              </svg>
              <span className="nm">
                <b className="t">Pull</b>
                <em>Bring anything you&apos;ve had this run into your hold. Uses a turn. Making new things earns more.</em>
              </span>
              <b className="c">{state.pulls}</b>
            </button>
          )}
          <button
            type="button"
            className={row("wipe")}
            onClick={() => onHelper("wipe")}
            disabled={!wipeReady}
            aria-label={
              !wipeUnlocked
                ? `Wipe unlocks at level ${WIPE_UNLOCK_CHAPTER + 1}`
                : wipeReady
                  ? "Wipe the board, costs all your helpers"
                  : "Wipe needs at least one helper"
            }
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />
            </svg>
            <span className="nm">
              <b className="t">Wipe</b>
              <em>
                {!wipeUnlocked
                  ? `Unlocks at level ${WIPE_UNLOCK_CHAPTER + 1}.`
                  : wipeReady
                    ? "Wipe the board. Costs all your helpers."
                    : "Needs at least one helper."}
              </em>
            </span>
          </button>
          <button
            type="button"
            className={row("undo")}
            onClick={() => onHelper("undo")}
            disabled={!canUndo}
            aria-label={
              canUndo
                ? `Undo last move, ${state.undos} left`
                : state.undos > 0
                  ? "Undo unavailable — no move to undo or last turn unlocked something"
                  : "Undo used"
            }
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 14l-5-5 5-5M4 9h10a6 6 0 0 1 0 12h-4" />
            </svg>
            <span className="nm">
              <b className="t">Undo</b>
              <em>
                Take back your last tile. Can&apos;t undo past a new discovery.
              </em>
            </span>
            <b className="c">{state.undos}</b>
          </button>
        </div>
      </ResponsiveSheet>
    </div>
  );
}
