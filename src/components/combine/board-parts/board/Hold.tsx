import React, { useEffect, useRef, useState } from "react";
import type { GameState } from "@/combine/engine";
import type { ThemeBundle } from "@/combine/types";
import { cap } from "@made-of/core/taxonomy";
import { CombineTile } from "@/components/combine/board-parts/CombineTile";
import {
  HelpersButton,
  type HelperKey,
} from "@/components/combine/board-parts/board/HelpersButton";

/** Hold tray geometry (px): the largest slot, the smallest, the gap and
 *  the side padding. Slots shrink so every one fits a row (16 at 375). */
const SLOT_MAX = 30;
const SLOT_MIN = 16;
const SLOT_GAP = 4;
const PAD_X = 6;
/** Room the "Hold" / "N held" tally needs beside the slots. */
const TALLY_W = 76;

/**
 * Under the board (T-0596, revising D23): a row of History, Recipes and
 * Helpers, then the hold tray, the old history strip's bordered box, which
 * sits just above the dealt tray. Filled slots drag onto the board (or tap,
 * then tap a cell); empty slots are dashed up to the capacity; a tray tile
 * dragged or tapped onto the tray is held.
 */
export function Hold({
  state,
  bundle,
  active,
  activeOk,
  dragging,
  selected,
  onSlotTap,
  onSlotPointerDown,
  onHoldTap,
  helpersOpen,
  clearMode,
  moveMode,
  shoreMode,
  pluckMode,
  onToggleHelpers,
  onHelper,
  helperGuide = null,
  leading,
  trailing,
  pullable,
  highlight,
  lock = false,
}: {
  state: GameState;
  bundle: ThemeBundle;
  /** True while a tray tile is being dragged and the pointer is over the
   *  zone — tells CSS to highlight the drop target. */
  active: boolean;
  /** True iff `active` and the drop would succeed (zone has room). When
   *  active but not ok, the zone paints a reject state. */
  activeOk: boolean;
  /** True whenever ANY drag is in progress. Used to hide the sticky
   *  tally chip so it doesn't obstruct the drop target visually. */
  dragging: boolean;
  /** Currently selected slot (tap-to-select), if any. A tray selection
   *  tapped on the zone stashes the tile; a hold selection shows the
   *  held tile as active so it can be placed on a board cell. */
  selected: { source: "tray" | "hold"; slot: number } | null;
  onSlotTap: (source: "tray" | "hold", slot: number) => void;
  onSlotPointerDown: (
    slot: number,
    source: "tray" | "hold",
    e: React.PointerEvent<HTMLButtonElement>,
  ) => void;
  onHoldTap: () => void;
  helpersOpen: boolean;
  clearMode: boolean;
  moveMode: boolean;
  shoreMode: boolean;
  pluckMode: boolean;
  onToggleHelpers: () => void;
  onHelper: (which: HelperKey) => void;
  /** Tutorial: the one helper the current step wants (others locked). */
  helperGuide?: HelperKey | null;
  /** First in the button row: the History button (T-0596). */
  leading?: React.ReactNode;
  /** Between History and Helpers: the phone recipes button (T-0397). */
  trailing?: React.ReactNode;
  /** Something in the history can be pulled (the Pull helper's gate). */
  pullable: boolean;
  /** Hold slots holding the active recipe chip's ingredients (T-0397). */
  highlight?: ReadonlySet<number> | null;
  /** Tutorial rails (T-0400): only highlighted held tiles can be used. */
  lock?: boolean;
}) {
  const empty = state.hold.every((v) => v == null);
  const heldCount = state.hold.reduce((n, v) => n + (v == null ? 0 : 1), 0);
  const hasRoom = state.hold.some((v) => v == null);
  const tapReady = selected?.source === "tray" && hasRoom;
  const isSel = (slot: number) =>
    selected?.source === "hold" && selected.slot === slot;
  const holdRef = useRef<HTMLDivElement | null>(null);
  const [overflow, setOverflow] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });
  const [width, setWidth] = useState(0);
  const n = state.hold.length;
  const inner = Math.max(0, width - 2 * PAD_X);
  const slot = n
    ? Math.max(SLOT_MIN, Math.min(SLOT_MAX, Math.floor((inner - (n - 1) * SLOT_GAP) / n)))
    : SLOT_MAX;
  const showTally = width > 0 && inner - (n * slot + (n - 1) * SLOT_GAP) >= TALLY_W;
  useEffect(() => {
    const el = holdRef.current;
    if (!el) return;
    const update = () => {
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setOverflow((prev) =>
        prev.left === left && prev.right === right ? prev : { left, right },
      );
      setWidth(el.clientWidth);
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, [state.hold.length]);
  const classes = ["cbshelf", "cbhold"];
  if (empty) classes.push("none");
  if (active) classes.push(activeOk ? "over" : "over-bad");
  if (tapReady) classes.push("tap-ready");
  if (dragging) classes.push("dragging");
  if (overflow.left) classes.push("ov-l");
  if (overflow.right) classes.push("ov-r");
  if (lock) classes.push("cblock");
  return (
    <div className="cbholdarea">
      <div className="cbholdrow">
        {leading}
        {trailing}
        <HelpersButton
          state={state}
          helpersOpen={helpersOpen}
          clearMode={clearMode}
          moveMode={moveMode}
          shoreMode={shoreMode}
          pluckMode={pluckMode}
          pullable={pullable}
          onToggleHelpers={onToggleHelpers}
          onHelper={onHelper}
          guide={helperGuide}
        />
      </div>
      <div
      ref={holdRef}
      className={classes.join(" ")}
      style={{ "--cbhs": `${slot}px` } as React.CSSProperties}
      data-cbholdzone="1"
      data-tour="hold"
      aria-label={`Hold, ${heldCount} of ${n} held. Drag or tap a tile here to save it for later.`}
      onClick={(e) => {
        if (selected?.source !== "tray") return;
        if ((e.target as HTMLElement).closest(".cbheld")) return;
        onHoldTap();
      }}
    >
      <span className="cbshelf-slots">
        {state.hold.map((id, slot) => {
          if (id == null) {
            return (
              <span
                key={`ph-${slot}`}
                className="cbslot cbslot-ph"
                aria-hidden="true"
              />
            );
          }
          const item = bundle.items.get(id);
          if (!item) return null;
          const sel = isSel(slot);
          const extra = `cbheld${sel ? " sel" : ""}${highlight?.has(slot) ? " hl" : ""}`;
          return (
            <CombineTile
              key={slot}
              variant="slot"
              item={item}
              className={extra}
              data-testid={`combine-hold-${slot}`}
              onPointerDown={(e) => onSlotPointerDown(slot, "hold", e)}
              onClick={() => onSlotTap("hold", slot)}
              onContextMenu={(e) => e.preventDefault()}
              aria-label={`Held: ${cap(item.name)}${sel ? ", selected" : ""}`}
              aria-pressed={sel}
            />
          );
        })}
      </span>
      {showTally && (
        <span className="cbshelf-empty cbshelf-tally" aria-hidden="true">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 3h12v18l-6-4-6 4z" />
          </svg>
          {empty ? <em>Hold</em> : <em>{heldCount} held</em>}
        </span>
      )}
      </div>
    </div>
  );
}
