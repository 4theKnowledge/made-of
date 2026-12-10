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
export { groupHistoryByLevel, type HistoryGroup } from '../../../../../packages/core/src/combine/history-groups';
