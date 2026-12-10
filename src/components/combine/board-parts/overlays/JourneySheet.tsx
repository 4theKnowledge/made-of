import React, { useEffect, useMemo, useRef, useState } from "react";
import { Pictogram } from "@/pictograms/Pictogram";
import type { GameState } from "@/combine/engine";
import { chapterIndex, chapterThreshold } from "@/combine/progression";
import {
  MISSIONS_PER_LEVEL,
  START_LIVES,
  isFinishedThing,
  missionLabel,
  missionReward,
  turnsLeft,
  type Mission,
} from "@/combine/missions";
import type { ThemeBundle } from "@/combine/types";
import type { CombineItem } from "@made-of/core/combine/types";
import { KIND, cap } from "@made-of/core/taxonomy";
import { LivesMeter, URGENT_TURNS } from "@/components/combine/board-parts/board/ChapterBar";
import { fillVar } from "@/components/combine/board-parts/util";
import { ResponsiveSheet } from "@/components/common/ResponsiveSheet";

/** Journey dialog. Two modes:
 *  - Daily: a fixed-target run, so chapter grouping is noise. Shows the
 *    goal + a flat list of this run's discoveries.
 *  - Endless/fast: chapter progression — "This chapter" always expanded,
 *    prior chapters collapsed with a ▸ toggle. */
export function JourneySheet({
  state,
  bundle,
  onInfo,
  onDismiss,
}: {
  state: GameState;
  bundle: ThemeBundle;
  onInfo: (id: string) => void;
  onDismiss: () => void;
}) {
  if (state.mode === "daily") {
    return (
      <DailyJourney
        state={state}
        bundle={bundle}
        onInfo={onInfo}
        onDismiss={onDismiss}
      />
    );
  }
  if (state.missions) {
    return (
      <MissionJourney
        state={state}
        bundle={bundle}
        onInfo={onInfo}
        onDismiss={onDismiss}
      />
    );
  }
  return (
    <ChapterJourney
      state={state}
      bundle={bundle}
      onInfo={onInfo}
      onDismiss={onDismiss}
    />
  );
}

/** Endless with missions (T-0458/T-0459): the open missions, each with
 *  its turns left and a preview of what it asks for. Mission history and
 *  this run's discoveries open as views inside the sheet. Mission cards
 *  on the board open this sheet. */
function MissionJourney({
  state,
  bundle,
  onInfo,
  onDismiss,
}: {
  state: GameState;
  bundle: ThemeBundle;
  onInfo: (id: string) => void;
  onDismiss: () => void;
}) {
  const level = state.chapter + 1;
  const toNext = Math.max(0, MISSIONS_PER_LEVEL - state.levelProgress);
  const [view, setView] = useState<"main" | "missions" | "finds">("main");
  const known = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    // Newest first: this run's finds, then the collection.
    for (const id of [...state.found].reverse().concat(state.lifetimeKnown)) {
      if (seen.has(id) || !bundle.items.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  }, [state.found, state.lifetimeKnown, bundle]);
  const missed = state.missionLog.filter((e) => !e.ok).length;

  if (view !== "main") {
    return (
      <ResponsiveSheet open onDismiss={onDismiss} ariaLabel="This run" className="cbagesheet">
        <button type="button" className="cbjback" onClick={() => setView("main")}>
          ‹ This run
        </button>
        {view === "missions" ? (
          <>
            <h3>Missions this run</h3>
            <p>
              {state.missionsDone} done{missed > 0 ? `, ${missed} missed` : ""}. Newest first.
            </p>
            <ol className="cbagelist cbjlog">
              {[...state.missionLog].reverse().map((e, i) => (
                <li key={i} className={e.ok ? "ok" : "miss"}>
                  <span className="mark" aria-label={e.ok ? "Done" : "Missed"}>{e.ok ? "✓" : "✗"}</span>
                  <span className="t">
                    {cap(missionLabel({ id: 0, kind: e.kind, target: e.target, need: e.need, have: 0, reward: 0, helper: null, dealtAt: 0, turns: null }, bundle))}
                  </span>
                  <span className="cbagemeta">turn {e.at}</span>
                </li>
              ))}
            </ol>
          </>
        ) : (
          <>
            <h3>Discoveries this run</h3>
            <p>{state.found.length} things made for the first time this run. Tap one for details.</p>
            <div className="cbagelist">
              <div className="cbjchips">
                {[...state.found].reverse().map((id) => {
                  const it = bundle.items.get(id);
                  return it ? <ItemChip key={id} item={it} onInfo={onInfo} /> : null;
                })}
              </div>
            </div>
          </>
        )}
        <button type="button" className="cbh cbback" onClick={onDismiss}>
          Done
        </button>
      </ResponsiveSheet>
    );
  }

  return (
    <ResponsiveSheet open onDismiss={onDismiss} ariaLabel="This run" className="cbagesheet">
      <span className="k">This run</span>
      <h3 className="cbjhead">
        <span>Level {level}</span>
        {state.lives != null && (
          <span className="cbjlives" aria-label={`${state.lives} of ${START_LIVES} lives`}>
            <LivesMeter lives={state.lives} />
            <span>{state.lives} {state.lives === 1 ? "life" : "lives"}</span>
          </span>
        )}
      </h3>
      <p>
        {toNext} more mission{toNext === 1 ? "" : "s"} to Level {level + 1}.
        {state.lives != null && " Run out of turns on one and you lose a life."}
      </p>
      <ol className="cbagelist">
        {(state.missions ?? []).map((m) => (
          <MissionCard key={m.id} m={m} state={state} bundle={bundle} known={known} onInfo={onInfo} />
        ))}
        <li className="cbjnav">
          <button type="button" onClick={() => setView("missions")} disabled={state.missionLog.length === 0}>
            <span>Missions this run</span>
            <span className="cbagemeta">
              {state.missionsDone} done{missed > 0 ? ` · ${missed} missed` : ""} ›
            </span>
          </button>
          <button type="button" onClick={() => setView("finds")} disabled={state.found.length === 0}>
            <span>Discoveries this run</span>
            <span className="cbagemeta">{state.found.length} ›</span>
          </button>
        </li>
      </ol>
      <button type="button" className="cbh cbback" onClick={onDismiss}>
        Done
      </button>
    </ResponsiveSheet>
  );
}

function MissionCard({
  m,
  state,
  bundle,
  known,
  onInfo,
}: {
  m: Mission;
  state: GameState;
  bundle: ThemeBundle;
  known: string[];
  onInfo: (id: string) => void;
}) {
  const left = turnsLeft(m, state.moves);
  const urgent = left != null && left <= URGENT_TURNS;
  const timePct = left != null && m.turns ? Math.round((100 * left) / m.turns) : null;
  let body: React.ReactNode = null;
  if (m.kind === "make" && m.target) {
    const it = bundle.items.get(m.target);
    if (it) {
      body = (
        <button type="button" className="cbjitem" onClick={() => onInfo(it.id)} aria-label={`${cap(it.name)}. More about it`}>
          <span className="cbslot" style={fillVar(it)}>
            <Pictogram name={it.name} tier={it.tier} kind={it.kind} symbol={it.symbol} />
          </span>
          <span className="txt">
            <b>{cap(it.name)}</b>
            <span className="kind">{KIND[it.kind] ?? cap(it.kind)}</span>
            {it.fact && <span className="fact">{it.fact}</span>}
          </span>
        </button>
      );
    }
  } else if (m.kind === "kind" || m.kind === "ship") {
    const examples =
      m.kind === "kind"
        ? known.filter((id) => bundle.items.get(id)?.kind === m.target)
        : known.filter((id) => isFinishedThing(bundle, id));
    const note =
      m.kind === "kind"
        ? `Any ${KIND[m.target ?? ""]?.toLowerCase() ?? m.target} counts, even one you've made before.`
        : "Finished things are made objects nothing else is built from, like bread or a sweater.";
    body = (
      <>
        <p className="cbjnote">{note}{examples.length > 0 ? " Ones you know:" : ""}</p>
        {examples.length > 0 && (
          <div className="cbjchips">
            {examples.slice(0, 5).map((id) => {
              const it = bundle.items.get(id);
              return it ? <ItemChip key={id} item={it} onInfo={onInfo} /> : null;
            })}
          </div>
        )}
      </>
    );
  } else if (m.kind === "fresh") {
    body = <p className="cbjnote">Anything you haven&apos;t made yet this run counts.</p>;
  }
  return (
    <li className={`cbagerow cbjmission${urgent ? " urgent" : ""}`}>
      <div className="cbjtop">
        <b>{cap(missionLabel(m, bundle))}</b>
        <span className="cbagemeta">{missionReward(m)}</span>
      </div>
      {left != null && (
        <div className="cbjtime">
          <span className="bar" aria-hidden="true"><i style={{ width: `${timePct ?? 0}%` }} /></span>
          <span className="cbagemeta">
            {m.need > 1 ? `${m.have}/${m.need} · ` : ""}
            {left} turn{left === 1 ? "" : "s"} left
          </span>
        </div>
      )}
      {left == null && m.need > 1 && <span className="cbagemeta">{m.have}/{m.need}</span>}
      {body}
    </li>
  );
}

/** A tile with its name under it. */
function ItemChip({ item, onInfo }: { item: CombineItem; onInfo: (id: string) => void }) {
  return (
    <button type="button" className="cbjchip" onClick={() => onInfo(item.id)} aria-label={`${cap(item.name)}. More about it`}>
      <span className="cbslot" style={fillVar(item)}>
        <Pictogram name={item.name} tier={item.tier} kind={item.kind} symbol={item.symbol} />
      </span>
      <span className="n">{cap(item.name)}</span>
    </button>
  );
}

function DailyJourney({
  state,
  bundle,
  onInfo,
  onDismiss,
}: {
  state: GameState;
  bundle: ThemeBundle;
  onInfo: (id: string) => void;
  onDismiss: () => void;
}) {
  const manifest = state.manifest ?? [];
  const foundCount = state.manifestFound.length;
  const total = manifest.length;
  // Items the player made that aren't on the manifest — tracked
  // separately so the player sees progress without the list turning
  // into noise. Rendered compactly below the grid.
  const bonus = state.bonus ?? [];
  const extras = state.found.filter((id) => !manifest.includes(id) && !bonus.includes(id));
  return (
    <ResponsiveSheet open onDismiss={onDismiss} ariaLabel="This run" className="cbagesheet">
      <span className="k">This run</span>
      {total > 0 ? (
        <>
          <h3>
            Daily — {foundCount} of {total} items found
          </h3>
          <p>
            {foundCount < total
              ? `${total - foundCount} to find · ${state.moves} turn${state.moves === 1 ? "" : "s"} so far. Fewer turns ranks higher.`
              : `Complete in ${state.coreTurns ?? state.moves} turn${(state.coreTurns ?? state.moves) === 1 ? "" : "s"}.`}
            {bonus.length > 0 &&
              (foundCount < total
                ? ` Bonus items are optional and only break ties.`
                : ` Your turns are locked in; keep going for bonus stars as long as you like, or tap End run in the ⋯ menu.`)}
          </p>
          {/* Lists scroll inside the sheet (`.cbagelist`); the heading and
              Done button stay put. */}
          <div className="cbagelist">
          <ManifestRowList
            manifest={manifest}
            manifestFound={state.manifestFound}
            moves={state.moves}
            bundle={bundle}
            onInfo={onInfo}
          />
          {bonus.length > 0 && (
            <>
              <p className="k" style={{ marginTop: 8 }}>
                Bonus — {state.bonusFound.length} of {bonus.length}
              </p>
              <ManifestRowList
                manifest={bonus}
                manifestFound={state.bonusFound}
                moves={state.moves}
                bundle={bundle}
                onInfo={onInfo}
                bonus
              />
            </>
          )}
          {extras.length > 0 && (
            <>
              <p className="k" style={{ marginTop: 8 }}>
                Extra discoveries
              </p>
              <div className="cbagefinds" aria-label="Extra discoveries">
                {extras.map((id) => {
                  const it = bundle.items.get(id);
                  if (!it) return null;
                  return <DiscoveryTile key={id} item={it} onInfo={onInfo} />;
                })}
              </div>
            </>
          )}
          </div>
        </>
      ) : (
        <>
          <h3>
            Daily — {state.found.length} discover{state.found.length === 1 ? "y" : "ies"} this run
          </h3>
          <p>
            {state.moves} turn{state.moves === 1 ? "" : "s"} so far. Fewer turns ranks higher on today&apos;s leaderboard.
          </p>
          {state.found.length > 0 && (
            <div className="cbagefinds" aria-label="Found this run">
              {state.found.map((id) => {
                const it = bundle.items.get(id);
                if (!it) return null;
                return <DiscoveryTile key={id} item={it} onInfo={onInfo} />;
              })}
            </div>
          )}
        </>
      )}
      <button type="button" className="cbh cbback" onClick={onDismiss}>
        Done
      </button>
    </ResponsiveSheet>
  );
}

function ChapterJourney({
  state,
  bundle,
  onInfo,
  onDismiss,
}: {
  state: GameState;
  bundle: ThemeBundle;
  onInfo: (id: string) => void;
  onDismiss: () => void;
}) {
  const foundCount = state.found.length;
  // Endless with missions (T-0458): chapters are levels, earned by
  // missions rather than a discovery count.
  const levels = state.missions != null;
  const word = levels ? "Level" : "Chapter";
  const currentChapter = levels ? state.chapter + 1 : chapterIndex(foundCount) + 1;
  const nextThreshold = levels ? Number.POSITIVE_INFINITY : chapterThreshold(currentChapter);
  const finite = Number.isFinite(nextThreshold);
  const left = finite ? Math.max(0, nextThreshold - foundCount) : 0;
  const missionsLeft = Math.max(0, MISSIONS_PER_LEVEL - state.levelProgress);

  // Group discoveries by the chapter the player was in when they found
  // them. Chapter 0 is the graceful fallback for saves predating chapter
  // attribution — rendered as "Chapter —".
  const foundByChapter = useMemo(() => {
    const m = new Map<number, string[]>();
    for (const id of state.found) {
      const ch = state.discoveredAtChapter?.[id] ?? 0;
      let list = m.get(ch);
      if (!list) {
        list = [];
        m.set(ch, list);
      }
      list.push(id);
    }
    return m;
  }, [state.found, state.discoveredAtChapter]);

  const [openChapters, setOpenChapters] = useState<Set<number>>(() => new Set());
  const toggleChapter = (ch: number) =>
    setOpenChapters((prev) => {
      const next = new Set(prev);
      if (next.has(ch)) next.delete(ch);
      else next.add(ch);
      return next;
    });

  const chapterNums = [...foundByChapter.keys()]
    .filter((c) => c > 0)
    .sort((a, b) => b - a);
  const prior = chapterNums.filter((c) => c !== currentChapter);
  const thisFinds = foundByChapter.get(currentChapter) ?? [];
  const chapterSpan = (ch: number): number | null => {
    if (levels) return null;
    const lo = chapterThreshold(ch - 1);
    const hi = chapterThreshold(ch);
    if (!Number.isFinite(hi)) return null;
    return hi - lo;
  };
  const thisSpan = chapterSpan(currentChapter);

  return (
    <ResponsiveSheet open onDismiss={onDismiss} ariaLabel="This run" className="cbagesheet">
      <span className="k">This run</span>
      <h3>{word} {currentChapter} — {foundCount} discoveries</h3>
      <p>
        {levels ? (
          <>Finish {missionsLeft} more mission{missionsLeft === 1 ? "" : "s"} to reach Level {currentChapter + 1}. Missions done this run: {state.missionsDone}.</>
        ) : finite ? (
          <>Keep discovering. {left} more unique find{left === 1 ? "" : "s"} and you reach Chapter {currentChapter + 1}.</>
        ) : (
          <>You&apos;re deep into the collection — keep making new things to push your score higher.</>
        )}
      </p>
      <ol className="cbagelist">
        <li key={`chapter-${currentChapter}`} className="cbagerow on">
          <div className="cbagerow-top">
            <b className="cbageno">This {word.toLowerCase()}</b>
            <span className="cbagemeta">
              {thisSpan == null
                ? `${thisFinds.length} found`
                : `${thisFinds.length} of ${thisSpan} found`}
            </span>
          </div>
          {thisFinds.length > 0 && (
            <div className="cbagefinds" aria-label="Found this chapter">
              {thisFinds.map((id) => {
                const it = bundle.items.get(id);
                if (!it) return null;
                return <DiscoveryTile key={id} item={it} onInfo={onInfo} />;
              })}
            </div>
          )}
        </li>
        {prior.map((ch) => {
          const finds = foundByChapter.get(ch) ?? [];
          const isOpen = openChapters.has(ch);
          const span = ch === 0 ? null : chapterSpan(ch);
          const metaText =
            span == null
              ? `${finds.length} found`
              : `${finds.length} of ${span} found`;
          return (
            <li key={`chapter-${ch}`} className="cbagerow past">
              <button
                type="button"
                className="cbagerow-top"
                onClick={() => toggleChapter(ch)}
                aria-expanded={isOpen}
                style={{
                  background: "transparent",
                  border: 0,
                  padding: 0,
                  width: "100%",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  cursor: "pointer",
                }}
              >
                <b className="cbageno">{word} {ch === 0 ? "—" : ch}</b>
                <span className="cbagemeta">{metaText} {isOpen ? "▾" : "▸"}</span>
              </button>
              {isOpen && finds.length > 0 && (
                <div className="cbagefinds" aria-label={`Found in ${word} ${ch}`}>
                  {finds.map((id) => {
                    const it = bundle.items.get(id);
                    if (!it) return null;
                    return <DiscoveryTile key={id} item={it} onInfo={onInfo} />;
                  })}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <button type="button" className="cbh cbback" onClick={onDismiss}>
        Done
      </button>
    </ResponsiveSheet>
  );
}

/** In-run manifest list for the Daily Journey sheet. One row per manifest
 *  item, with a trailing "Nt ago" chip for found items. Attribution is
 *  tracked client-side via a ref — the engine state does not record a
 *  per-manifest `foundAt`, and the data is cosmetic only. The ref resets
 *  when the manifest identity changes (daily rollover or new run). */
function ManifestRowList({
  manifest,
  manifestFound,
  moves,
  bundle,
  onInfo,
  bonus = false,
}: {
  manifest: string[];
  manifestFound: string[];
  moves: number;
  bundle: ThemeBundle;
  onInfo: (id: string) => void;
  /** Bonus row (T-0383): unfound items read "bonus ★" instead of "to find". */
  bonus?: boolean;
}) {
  const foundSet = useMemo(() => new Set(manifestFound), [manifestFound]);
  const manifestKey = manifest.join(",");

  // id → moves value at the turn the item was first marked found.
  const foundAtRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    foundAtRef.current = new Map();
  }, [manifestKey]);

  useEffect(() => {
    const map = foundAtRef.current;
    for (const id of manifestFound) {
      if (!map.has(id)) map.set(id, moves);
    }
  }, [manifestFound, moves]);

  return (
    <ol className="cbmanifest-rows" aria-label={bonus ? "Today's bonus items" : "Today's find list"}>
      {manifest.map((id) => {
        const it = bundle.items.get(id);
        const found = foundSet.has(id);
        const foundAt = foundAtRef.current.get(id);
        const delta = found && foundAt != null ? Math.max(0, moves - foundAt) : null;
        const label = it ? cap(it.name) : id;
        const meta = found
          ? delta === 0 || delta == null
            ? "just now"
            : `${delta}t ago`
          : bonus
            ? "bonus ★"
            : "to find";
        const title = `${label} · ${found ? "found" : bonus ? "bonus" : "to find"}`;
        return (
          <li key={id} className={`cbmanifest-row${found ? " found" : ""}`}>
            <button
              type="button"
              className="cbmanifest-row-btn"
              onClick={() => onInfo(id)}
              aria-label={title}
              title={title}
              disabled={!it}
            >
              <span
                className="cbmanifest-row-ic"
                style={it ? fillVar(it) : undefined}
                aria-hidden="true"
              >
                {it ? (
                  <Pictogram
                    name={it.name}
                    tier={it.tier}
                    kind={it.kind}
                    symbol={it.symbol}
                  />
                ) : null}
                {found && <span className="cbmanifest-row-check">✓</span>}
              </span>
              <span className="cbmanifest-row-name">{label}</span>
              <span className="cbmanifest-row-meta">{meta}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function DiscoveryTile({
  item,
  onInfo,
}: {
  item: CombineItem;
  onInfo: (id: string) => void;
}) {
  return (
    <button
      type="button"
      className="cbslot"
      style={fillVar(item)}
      title={cap(item.name)}
      aria-label={`${cap(item.name)}. Show how it's made`}
      onClick={() => onInfo(item.id)}
    >
      <Pictogram
        name={item.name}
        tier={item.tier}
        kind={item.kind}
        symbol={item.symbol}
      />
    </button>
  );
}
