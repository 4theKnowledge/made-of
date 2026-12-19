/**
 * The shared pure modules Combine needs from packages/core: the view diff
 * and the share text. The app isn't linked to `@made-of/core` yet (only to
 * the contract), so this file imports them by path; Metro already watches
 * packages/. When the app depends on `@made-of/core`, only these imports
 * change.
 */
export { applyDiff } from '../../../../../packages/core/src/combine/move-view';
export {
  dailyShare,
  dailySummary,
  endlessShareText,
  type DailyShareSummary,
  type ShareCatalog,
  type SharePayload,
} from '../../../../../packages/core/src/combine/share';
export {
  DAILY_INTRO_PLAYED,
  DAILY_INTRO_SCORING,
  dailyIntroCells,
  dailyIntroGoal,
  dailyIntroKicker,
  dailyPlayedCells,
  dailyResultLine,
  recordShareSummary,
  type DailyIntroRecord,
  type DailyIntroResult,
  type IntroCell,
} from '../../../../../packages/core/src/combine/daily-intro';
export { groupHistoryByLetter, groupHistoryByLevel, type HistoryGroup } from '../../../../../packages/core/src/combine/history-groups';
export {
  MISSION_EXAMPLES_LEAD,
  MISSION_EXAMPLES_SHOWN,
  missionNote,
  missionTitle,
  focusName,
} from '../../../../../packages/core/src/combine/mission-examples';

// The engine, for device prediction (T-0647): the app predicts moves
// with the server's own reducer from the board's kit and a blind rng; the
// server deals and makes every random choice.
export {
  reduce,
  SCORE_RULES,
  REWARD_TURNS,
  STREAK_MAX,
  STREAK_STEP,
  streakBonus,
  type LevelReward,
  type ScoreSource,
  type Action as EngineAction,
  type Event as EngineEvent,
  type GameState,
} from '../../../../../packages/core/src/combine/engine/engine';
export type { ThemeBundle } from '../../../../../packages/core/src/combine/engine/bundle';
export { BlindRngError } from '../../../../../packages/core/src/combine/engine/rng';
export {
  PREDICTABLE_ACTIONS,
  applyPredictDiff,
  kitBundle,
  mergeKit,
  sameVisibleEvents,
  type Kit,
} from '../../../../../packages/core/src/combine/engine/kit';
export { affordances, catalog, itemIds, thinClientView } from '../../../../../packages/core/src/combine/engine/thin';
export {
  CHALLENGE_CRUMBLE,
  CHALLENGE_EVERY,
  CHALLENGE_NEED_EXTRA,
  CHALLENGE_REWARD,
  CHALLENGE_TURNS,
  isChallengeLevel,
  ESCALATE_NEED_EVERY,
  startLevels,
  ESCALATE_REWARD_STEP,
  HELPER_CHANCE,
  MISSION_FLAT_REWARD,
  MISSION_MAKE_REWARD,
  missionTurns,
} from '../../../../../packages/core/src/combine/engine/missions';
export { diffViews } from '../../../../../packages/core/src/combine/move-view';
export { groupBySubkind, kindName, type SubkindGroup } from '../../../../../packages/core/src/combine/book-groups';
