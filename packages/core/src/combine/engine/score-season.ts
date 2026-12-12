/** Endless score season (T-0459). Bump when endless scoring changes so
 *  much that old and new runs can't share a best score. Stamped on
 *  `progress.result.scoreSeason` for endless runs; in-game bests are keyed
 *  by it; stats show earlier seasons' bests separately. Season 1 is
 *  everything before missions (rows without the field). Kept in its own
 *  module so stats code can read it without importing the engine. */
export const SCORE_SEASON = 2;
