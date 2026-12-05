"use client";

import React, { useMemo, useState } from "react";
import { Pictogram } from "@/pictograms/Pictogram";
import type { GameState } from "@/combine/engine";
import type { ThemeBundle } from "@/combine/types";
import { cap } from "@/lib/taxonomy";
import { fillVar } from "@/components/combine/board-parts/util";
import { ResponsiveSheet } from "@/components/common/ResponsiveSheet";

/** Pantry sheet (T-0393/T-0394): everything this run has had (starters,
 *  dealt tiles, things made), A–Z by default or newest first, with a search box once the
 *  list gets long. Tapping an item opens its detail card, which shows how
 *  it's made and offers "Pull into hold" when it can be pulled. */
export function PantrySheet({
  state,
  bundle,
  onSelect,
  onDismiss,
}: {
  state: GameState;
  bundle: ThemeBundle;
  onSelect: (id: string) => void;
  onDismiss: () => void;
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"az" | "newest">("az");
  const made = useMemo(() => new Set(state.found), [state.found]);
  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = state.pantry
      .map((id) => bundle.items.get(id))
      .filter((it): it is NonNullable<typeof it> => !!it)
      .filter((it) => !q || it.name.toLowerCase().includes(q));
    return sort === "az" ? list.sort((a, b) => a.name.localeCompare(b.name)) : list.reverse();
  }, [state.pantry, bundle, query, sort]);
  return (
    <ResponsiveSheet open onDismiss={onDismiss} ariaLabel="Pantry" className="cbagesheet">
      <span className="k">Pantry</span>
      <h3>Everything you&apos;ve had this run</h3>
      <p>
        Tap an item to see how it&apos;s made, or pull a copy into your hold (uses a pull and a
        turn). {state.pulls} pull{state.pulls === 1 ? "" : "s"} left; making new things earns
        more.
      </p>
      <div className="cbpantry-tools">
        {state.pantry.length > 16 && (
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${state.pantry.length} items…`}
            aria-label="Search the pantry"
            className="cbpantry-search"
          />
        )}
        <div className="cbpantry-sort" role="radiogroup" aria-label="Sort the pantry">
          {(
            [
              ["az", "A–Z"],
              ["newest", "Newest"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={sort === key}
              className={sort === key ? "on" : undefined}
              onClick={() => setSort(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="cbagelist">
        <div className="cbmanifest" role="list" aria-label="Pantry items">
          {items.map((it) => {
            const label = cap(it.name);
            const wasMade = made.has(it.id);
            return (
              <button
                key={it.id}
                type="button"
                role="listitem"
                className="cbmanifest-tile"
                style={fillVar(it)}
                title={label}
                aria-label={`${label}${wasMade ? ", made this run" : ""}. Show details`}
                onClick={() => onSelect(it.id)}
              >
                <Pictogram name={it.name} tier={it.tier} kind={it.kind} symbol={it.symbol} />
                <em className="cbmanifest-name">{label}</em>
              </button>
            );
          })}
          {items.length === 0 && <p>Nothing matches.</p>}
        </div>
      </div>
      <button type="button" className="cbh cbback" onClick={onDismiss}>
        Done
      </button>
    </ResponsiveSheet>
  );
}
