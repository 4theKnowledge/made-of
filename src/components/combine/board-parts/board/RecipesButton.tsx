"use client";

import React, { useEffect, useRef, useState } from "react";
import type { ThemeBundle } from "@/combine/types";
import type { CombineRecipe } from "@made-of/core/combine/types";
import { RecipeChips } from "./ReachableColumn";

/**
 * Phone-width stand-in for the reachable-recipes column (T-0397). The
 * column cost the board ~12% of its width on a phone, and the board has to
 * fit on screen without scrolling. Here it's a small button in the hold row
 * showing how many recipes are ready; tapping it lays the same chips over
 * the hold tray, so nothing covers the board and nothing moves (the hold
 * comes back on close, T-0596). Chips
 * still toggle the ingredient highlight on the board. Hidden above 600px,
 * where the column stays.
 */
/** Two tiles feeding into a third: "combine these". */
const RECIPES_ICON = "M3 3h6v6H3zM15 3h6v6h-6zM9 15h6v6H9zM6 9v3h12V9M12 12v3";

export function RecipesButton({
  bundle,
  recipes,
  found,
  activeRecipeId,
  onChipTap,
  onClose,
}: {
  bundle: ThemeBundle;
  recipes: CombineRecipe[];
  found: ReadonlySet<string>;
  activeRecipeId: string | null;
  onChipTap: (recipe: CombineRecipe) => void;
  /** Called when the strip closes, so the parent can clear the highlight. */
  onClose: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const n = recipes.length;
  // Edge fades when chips run off either side, same as the hold zone.
  const [overflow, setOverflow] = useState({ left: false, right: false });
  useEffect(() => {
    const el = stripRef.current;
    if (!open || !el) return;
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
  }, [open, n]);

  const close = () => {
    setOpen(false);
    onClose();
  };

  // Close on a tap outside the button and strip.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current?.contains(e.target as Node)) return;
      close();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Nothing left to show: close.
  useEffect(() => {
    if (open && n === 0) close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n, open]);

  return (
    <div className={`cbrecipes${open && n > 0 ? " open" : ""}`} ref={wrapRef} data-tour="recipes">
      <button
        type="button"
        className={`cbh cbrecipes-btn${open ? " on" : ""}${n === 0 ? " none" : ""}`}
        aria-expanded={open}
        aria-label={
          n === 0
            ? "No recipes ready with your current tiles"
            : `${n} recipe${n === 1 ? "" : "s"} ready with your current tiles. ${open ? "Hide" : "Show"} them`
        }
        disabled={n === 0}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d={RECIPES_ICON} />
        </svg>
        <span className="lbl">Recipes</span>
        <b>{n}</b>
      </button>
      {open && n > 0 && (
        // Same box as the hold zone (`cbshelf`) so swapping one for the
        // other changes nothing about the row's size or position.
        <div
          ref={stripRef}
          className={`cbshelf cbrecipes-pop${overflow.left ? " ov-l" : ""}${overflow.right ? " ov-r" : ""}`}
          role="group"
          aria-label="Recipes ready now"
        >
          <div className="cbshelf-slots">
            <RecipeChips
              bundle={bundle}
              recipes={recipes}
              found={found}
              activeRecipeId={activeRecipeId}
              onChipTap={onChipTap}
            />
          </div>
          {/* Same tally as the hold ("2 held"); chips scroll under it. */}
          <span className="cbshelf-empty cbshelf-tally" aria-hidden="true">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d={RECIPES_ICON} />
            </svg>
            <em>
              {n} recipe{n === 1 ? "" : "s"}
            </em>
          </span>
        </div>
      )}
    </div>
  );
}
