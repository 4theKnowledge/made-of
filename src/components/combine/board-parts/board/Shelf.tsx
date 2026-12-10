import React, { useEffect, useRef, useState } from "react";
import { hasHistory, type GameState } from "@/combine/engine";
import type { ThemeBundle } from "@/combine/types";
import { cap } from "@made-of/core/taxonomy";
import type { Fx } from "@/components/combine/board-parts/types";
import { CombineTile } from "@/components/combine/board-parts/CombineTile";
import { countBadge } from "@/components/combine/board-parts/util";

export function Shelf({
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
  /** Item ids the player just unlocked in their lifetime collection and
   *  hasn't yet acknowledged (by opening the DetailCard). Each tile
   *  flagged here renders a ★ badge. Omitted or empty = no badges. */
  newUnlocks?: ReadonlySet<string>;
  onInfo: (id: string) => void;
  /** Open the full history sheet (T-0394). Only used in history modes. */
  onOpenHistory?: () => void;
}) {
  // In history modes (daily, endless) the strip is the whole history:
  // everything this run has had, made or dealt (T-0394). Otherwise it's
  // every make (mids and terminal shipped items alike). Newest first so
  // recent activity is visible without scrolling.
  const historyMode = hasHistory(state.mode) && !!onOpenHistory;
  const ids = historyMode ? [...state.history].reverse() : [...state.found].reverse();
  const madeSet = new Set(state.found);
  const madeN = state.found.length;
  const empty = ids.length === 0;
  // Flash the most recent discovery when its sparkle fx fires. Repeats
  // don't flash — the badge count change is the cue.
  const freshlyMade = fx.discover != null ? ids[0] ?? null : null;
  const shelfRef = useRef<HTMLDivElement | null>(null);
  const [overflow, setOverflow] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });
  useEffect(() => {
    const el = shelfRef.current;
    if (!el) return;
    const update = () => {
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setOverflow((prev) =>
        prev.left === left && prev.right === right ? prev : { left, right },
      );
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, [ids.length]);
  return (
    <div
      ref={shelfRef}
      className={`cbshelf${empty ? " none" : ""}${overflow.left ? " ov-l" : ""}${overflow.right ? " ov-r" : ""}${historyMode ? " cbshelf-history" : ""}`}
      aria-label={
        historyMode
          ? `History: ${ids.length} item${ids.length === 1 ? "" : "s"}, ${madeN} made, ${state.pulls} pull${state.pulls === 1 ? "" : "s"} left. Open your history`
          : `Made this run: ${ids.length}`
      }
      data-tour="shelf"
      // History modes (T-0394): the whole strip is one target that opens the
      // history sheet; items there open their detail card.
      {...(historyMode
        ? {
            role: "button",
            tabIndex: 0,
            onClick: onOpenHistory,
            onKeyDown: (e: React.KeyboardEvent) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onOpenHistory?.();
              }
            },
          }
        : {})}
    >
      <span className="cbshelf-slots">
        {ids.map((id) => {
          const item = bundle.items.get(id);
          if (!item) return null;
          const n = state.madeCounts[id] ?? 1;
          const isNew = id === freshlyMade;
          const isUnlocked = newUnlocks?.has(id) ?? false;
          const made = madeSet.has(id);
          const classes: string[] = [];
          if (isNew) classes.push("new");
          if (isUnlocked) classes.push("unlock");
          // Dealt but not made this run: shown muted (T-0394).
          if (historyMode && !made) classes.push("had");
          return (
            <CombineTile
              key={id}
              {...(historyMode
                ? { as: "span" as const, "aria-hidden": true }
                : {
                    onClick: () => onInfo(id),
                    "aria-label": `${cap(item.name)}${n > 1 ? `, ×${n}` : ""}${
                      isUnlocked ? ", new in your collection" : ""
                    }. Show how it's made`,
                  })}
              variant="slot"
              item={item}
              className={classes.length ? classes.join(" ") : undefined}
              title={cap(item.name)}
            >
              {made && n > 1 && <b>{countBadge(n)}</b>}
              {isUnlocked && (
                <span className="cbunlock-star" aria-hidden="true">
                  ★
                </span>
              )}
            </CombineTile>
          );
        })}
        {!empty && <span className="cbslot cbslot-next" aria-hidden="true" />}
        {empty &&
          Array.from({ length: 4 }).map((_, i) => (
            <span key={i} className="cbslot cbslot-ph" aria-hidden="true" />
          ))}
      </span>
      {historyMode ? (
        <span className="cbshelf-empty cbshelf-tally" aria-hidden="true">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 4h16v6H4zM8 10v4h8v-4M12 14v6M9 17l3 3 3-3" />
          </svg>
          <em>
            {state.pulls} pull{state.pulls === 1 ? "" : "s"}
          </em>
          <span className="cbshelf-open" aria-hidden="true">›</span>
        </span>
      ) : (
        <span className="cbshelf-empty cbshelf-tally" aria-hidden="true">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 12a9 9 0 1 0 3-6.7" />
            <path d="M3 4v5h5" />
            <path d="M12 7v5l3 2" />
          </svg>
          {empty ? <em>History</em> : <em>{ids.length} made</em>}
        </span>
      )}
    </div>
  );
}
