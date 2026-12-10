import React from "react";
import type { GameState } from "@/combine/engine";
import type { ThemeBundle } from "@/combine/types";
import { cap } from "@made-of/core/taxonomy";
import { CombineTile } from "@/components/combine/board-parts/CombineTile";

export function Tray({
  state,
  bundle,
  highlight,
  lock = false,
  selected,
  onSlotTap,
  onSlotPointerDown,
}: {
  state: GameState;
  bundle: ThemeBundle;
  /** Slots holding the active recipe chip's ingredients (T-0397). */
  highlight?: ReadonlySet<number> | null;
  /** Tutorial rails (T-0400): only highlighted tiles can be picked up. */
  lock?: boolean;
  selected: { source: "tray" | "hold"; slot: number } | null;
  onSlotTap: (source: "tray" | "hold", slot: number) => void;
  onSlotPointerDown: (
    slot: number,
    source: "tray" | "hold",
    e: React.PointerEvent<HTMLButtonElement>,
  ) => void;
}) {
  const isSel = (slot: number) =>
    selected?.source === "tray" && selected.slot === slot;
  return (
    <div className={`cbtray${lock ? " cblock" : ""}`} aria-label="Tray" data-tour="tray">
      {state.tray.map((id, slot) => {
        if (id == null) {
          return (
            <div key={slot} className="cbp empty" aria-hidden="true" />
          );
        }
        const item = bundle.items.get(id);
        if (!item) return <div key={slot} className="cbp empty" />;
        const sel = isSel(slot);
        const isTool = bundle.tools.has(id);
        return (
          <CombineTile
            key={slot}
            variant="tray"
            item={item}
            label
            className={[sel ? "sel" : "", highlight?.has(slot) ? "hl" : ""].filter(Boolean).join(" ") || undefined}
            data-cbp={slot}
            data-testid={`combine-tray-${slot}`}
            onPointerDown={(e) => onSlotPointerDown(slot, "tray", e)}
            onClick={() => onSlotTap("tray", slot)}
            onContextMenu={(e) => e.preventDefault()}
            aria-label={`Tray slot ${slot + 1}: ${cap(item.name)}${sel ? ", selected" : ""}`}
            aria-pressed={sel}
          >
            {isTool && <span className="tool">tool</span>}
          </CombineTile>
        );
      })}
    </div>
  );
}
