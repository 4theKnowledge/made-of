"use client";

import React, { useMemo, useState } from "react";
import { Pictogram } from "@/pictograms/Pictogram";
import type { GameState } from "@/combine/engine";
import type { ThemeBundle } from "@/combine/types";
import { cap } from "@made-of/core/taxonomy";
import { countBadge, fillVar } from "@/components/combine/board-parts/util";
import { ResponsiveSheet } from "@/components/common/ResponsiveSheet";
import { groupHistoryByLevel } from "@made-of/core/combine/history-groups";

/** History sheet (T-0393/T-0394): everything this run has had (starters,
 *  dealt tiles, things made), A–Z by default or newest first, with a search box once the
 *  list gets long. Browsing is just looking: tapping an item opens its
 *  detail card. Opened from the Pull helper (`pick`, T-0596), a tap pulls
 *  that item into the hold instead; ones that can't come back are locked. */
export function HistorySheet({
  state,
  bundle,
  onSelect,
  onDismiss,
  guide = null,
  newUnlocks,
  pick,
}: {
  state: GameState;
  bundle: ThemeBundle;
  /** Unacknowledged lifetime unlocks: these tiles get the ★ badge, same
   *  as the shelf. Opening the detail card acknowledges them. */
  newUnlocks?: ReadonlySet<string>;
  onSelect: (id: string) => void;
  /** Tutorial (T-0400): mark this item and lock the others. */
  guide?: string | null;
  onDismiss: () => void;
  /** Pull's pick mode: why an item can't be pulled (null = it can), and
   *  the pull itself. */
  pick?: { blocked: (id: string) => string | null; onPull: (id: string) => void };
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"az" | "newest" | "level">("az");
  // T-0580: the Level sort is endless only (fast has no history; the daily
  // has no levels).
  const levels = state.mode === "endless";
  const by = sort === "level" && !levels ? "az" : sort;
  const made = useMemo(() => new Set(state.found), [state.found]);
  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = state.history
      .map((id) => bundle.items.get(id))
      .filter((it): it is NonNullable<typeof it> => !!it)
      .filter((it) => !q || it.name.toLowerCase().includes(q));
    return by === "newest" ? list.reverse() : list.sort((a, b) => a.name.localeCompare(b.name));
  }, [state.history, bundle, query, by]);
  const groups = useMemo(
    () => (by === "level" ? groupHistoryByLevel(items, state.historyLevel) : [{ label: null, items }]),
    [by, items, state.historyLevel],
  );
  const tile = (it: (typeof items)[number]) => {
    const label = cap(it.name);
    const wasMade = made.has(it.id);
    const n = state.madeCounts[it.id] ?? 1;
    const isUnlocked = newUnlocks?.has(it.id) ?? false;
    const blocked = pick ? pick.blocked(it.id) : null;
    const cls = ["cbmanifest-tile"];
    if (isUnlocked) cls.push("unlock");
    if (guide) cls.push(guide === it.id ? "cbguide" : "cblocked");
    else if (blocked) cls.push("cblocked");
    return (
      <button
        key={it.id}
        type="button"
        role="listitem"
        className={cls.join(" ")}
        style={fillVar(it)}
        title={label}
        aria-label={
          pick
            ? blocked === "finished"
              ? `${label}, finished: can't be pulled`
              : blocked
                ? `${label}, already in play: can't be pulled`
                : `Pull ${label} into your hold`
            : `${label}${wasMade ? `, made this run${n > 1 ? ` ×${n}` : ""}` : ""}${
                isUnlocked ? ", new in your collection" : ""
              }. Show details`
        }
        disabled={blocked != null}
        onClick={() => (pick ? pick.onPull(it.id) : onSelect(it.id))}
      >
        <Pictogram name={it.name} tier={it.tier} kind={it.kind} symbol={it.symbol} />
        <em className="cbmanifest-name">{label}</em>
        {wasMade && n > 1 && (
          <b className="cbmanifest-count" aria-hidden="true">
            {countBadge(n)}
          </b>
        )}
        {isUnlocked && (
          <span className="cbunlock-star" aria-hidden="true">
            ★
          </span>
        )}
      </button>
    );
  };
  return (
    <ResponsiveSheet open onDismiss={onDismiss} ariaLabel={pick ? "Pull" : "History"} className="cbagesheet">
      <span className="k">{pick ? "Pull" : "History"}</span>
      <h3>{pick ? "Pick something to pull into your hold" : <>Everything you&apos;ve had this run</>}</h3>
      <p>
        {pick
          ? `Uses a pull and a turn. ${state.pulls} pull${state.pulls === 1 ? "" : "s"} left; making new things earns more.`
          : "Tap an item to see how it’s made."}
      </p>
      <div className="cbhistory-tools">
        {state.history.length > 16 && (
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${state.history.length} items…`}
            aria-label="Search your history"
            className="cbhistory-search"
          />
        )}
        <div className="cbhistory-sort" role="radiogroup" aria-label="Sort your history">
          {(
            [
              ["az", "A–Z"],
              ["newest", "Newest"],
              ...(levels ? ([["level", "Level"]] as const) : []),
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={by === key}
              className={by === key ? "on" : undefined}
              onClick={() => setSort(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="cbagelist">
        {groups.map((g) => (
          <React.Fragment key={g.label ?? "all"}>
            {g.label && <p className="cbmanifest-label">{g.label}</p>}
            <div className="cbmanifest" role="list" aria-label={g.label ? `History items, ${g.label}` : "History items"}>
              {g.items.map(tile)}
            </div>
          </React.Fragment>
        ))}
        {items.length === 0 && <p>Nothing matches.</p>}
      </div>
      <button type="button" className="cbh cbback" onClick={onDismiss}>
        Done
      </button>
    </ResponsiveSheet>
  );
}
