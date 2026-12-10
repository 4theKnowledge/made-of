import React from "react";
import type { GameState } from "@/combine/engine";
import { chapterIndex, chapterThreshold } from "@/combine/progression";
import type { ThemeBundle } from "@/combine/types";
import { MISSIONS_PER_LEVEL, START_LIVES, missionLabel, missionReward, turnsLeft } from "@/combine/missions";
import { cap } from "@made-of/core/taxonomy";

export function ChapterBar({
  state,
  bundle,
  onAges,
}: {
  state: GameState;
  bundle: ThemeBundle;
  /** Opens the Journey sheet (missions + discoveries in endless). */
  onAges: () => void;
}) {
  // Endless with missions (T-0458): the level + three mission cards
  // replace the chapter bar.
  if (state.missions) {
    return <MissionStrip state={state} bundle={bundle} onAges={onAges} />;
  }
  // Daily with a manifest reads manifest progress, not chapter progression
  // — the manifest is what ends the run, so chapters would be noise.
  // Legacy daily (null manifest) falls through to the endless path.
  const dailyManifest =
    state.mode === "daily" && state.manifest && state.manifest.length > 0
      ? state.manifest
      : null;
  if (dailyManifest) {
    const total = dailyManifest.length;
    const foundN = state.manifestFound.length;
    const pct = Math.min(100, Math.round((foundN / Math.max(1, total)) * 100));
    const done = foundN >= total;
    const bonusTotal = state.bonus?.length ?? 0;
    const ariaLabel = done
      ? `Daily complete — all ${total} items found. Tap for details.`
      : `Daily — ${foundN} of ${total} items found. Tap for details.`;
    return (
      <div className="cbage" data-tour="chapter">
        <button
          type="button"
          className="cbageinfo"
          aria-label={ariaLabel}
          onClick={onAges}
        >
          <span className="bar">
            <i style={{ width: `${pct}%` }} />
            <span className="an">Daily</span>
            <span className="nx">
              {done
                ? bonusTotal > 0
                  ? `Complete · bonus ${state.bonusFound.length}/${bonusTotal}`
                  : "Complete"
                : `${foundN}/${total} items found`}
              <span className="cbage-chev" aria-hidden="true">›</span>
            </span>
          </span>
        </button>
      </div>
    );
  }

  // Endless / fast / legacy-daily: log-scaled chapters measured against
  // cumulative unique discoveries. "Ch N — X/Y → N+1".
  const foundCount = state.found.length;
  const chapter = chapterIndex(foundCount);
  const curThreshold = chapterThreshold(chapter);
  const nextThreshold = chapterThreshold(chapter + 1);
  const inChapter = foundCount - curThreshold;
  const chapterSpan = nextThreshold - curThreshold;
  const finite = Number.isFinite(nextThreshold);
  const chapterPct = !finite
    ? 100
    : Math.min(100, Math.round((inChapter / Math.max(1, chapterSpan)) * 100));
  const pct = chapterPct;
  const ariaLabel = finite
    ? `Chapter ${chapter + 1}. ${nextThreshold - foundCount} more unique finds to reach Chapter ${chapter + 2}. Tap for details.`
    : `Chapter ${chapter + 1} — open-ended. Tap for details.`;
  return (
    <div className="cbage" data-tour="chapter">
      <button
        type="button"
        className="cbageinfo"
        aria-label={ariaLabel}
        onClick={onAges}
      >
        <span className="bar">
          <i style={{ width: `${pct}%` }} />
          <span className="an">Ch {chapter + 1}</span>
          <span className="nx">
            {finite ? `${inChapter}/${chapterSpan} → Ch ${chapter + 2}` : "Open-ended"}
            <span className="cbage-chev" aria-hidden="true">›</span>
          </span>
        </span>
      </button>
    </div>
  );
}

/** Lives as small ink squares (T-0459). Shared with the run sheet. */
export function LivesMeter({ lives }: { lives: number }) {
  return (
    <span className="cblives" aria-hidden="true">
      {Array.from({ length: START_LIVES }, (_, i) => (
        <i key={i} className={i < lives ? "on" : undefined} />
      ))}
    </span>
  );
}

/** Turns left before a mission costs a life (T-0459). */
export const URGENT_TURNS = 5;

function MissionStrip({
  state,
  bundle,
  onAges,
}: {
  state: GameState;
  bundle: ThemeBundle;
  onAges: () => void;
}) {
  const missions = state.missions ?? [];
  const level = state.chapter + 1;
  const lives = state.lives;
  return (
    <div className="cbmissions" data-tour="chapter">
      <button
        type="button"
        className="cbmlevel"
        onClick={onAges}
        aria-label={`Level ${level}.${lives != null ? ` ${lives} of ${START_LIVES} lives.` : ""} ${MISSIONS_PER_LEVEL - state.levelProgress} missions to the next level. Tap for details.`}
      >
        <b>Lv {level}</b>
        {lives != null && <LivesMeter lives={lives} />}
      </button>
      {missions.map((m) => {
        const label = cap(missionLabel(m, bundle));
        const left = turnsLeft(m, state.moves);
        const urgent = left != null && left <= URGENT_TURNS;
        return (
          <button
            key={m.id}
            type="button"
            className="cbmission"
            onClick={onAges}
            aria-label={`Mission: ${label}. ${m.have} of ${m.need}.${left != null ? ` ${left} turns left.` : ""} Reward ${missionReward(m)}. Tap for details.`}
          >
            <span className="t">
              {label}
              {m.need > 1 && <em> {m.have}/{m.need}</em>}
            </span>
            {left != null && (
              <span className={`cbmturns${urgent ? " urgent" : ""}`} aria-hidden="true">
                {left}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
