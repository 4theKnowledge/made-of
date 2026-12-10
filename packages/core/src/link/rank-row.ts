/**
 * The Link result's rank row: what it says, and what tapping it does
 * (the app's RankRow; the web's LinkResultSheet has the same row).
 *
 * - No account at all (a 401 on finish): the sign-in prompt.
 * - A guest's silent anonymous account (T-0577, runbook 5a): ranked
 *   privately against the public board, "#N of M today · sign in to appear
 *   on the board"; tapping signs in. Until the rank is in, the prompt.
 * - Signed in: "#N of M today" once saved and ranked, opening the board.
 */

export type RankFinish = "idle" | "saving" | "saved" | "guest" | "failed";
/** null while loading, "none" when the server had no rank. */
export type RankState = { position: number; total: number } | "none" | null;
export type RankTap = "sign-in" | "retry" | "board" | null;

export interface RankRowInput {
  finish: RankFinish;
  /** Playing on a silent anonymous account (no full sign-in). */
  anonymous: boolean;
  /** The saved solve counts for the board (its moves were tallied). */
  ranked: boolean;
  rank: RankState;
}

export interface RankRowText {
  pos: string;
  label: string;
  tap: RankTap;
}

const SIGN_IN: RankRowText = { pos: "Sign in", label: "to save it and rank from tomorrow", tap: "sign-in" };

/** Whether the row should ask the server for a rank. */
export function wantsRank({ finish, ranked }: Pick<RankRowInput, "finish" | "ranked">): boolean {
  return finish === "saved" && ranked;
}

export function rankRowText({ finish, anonymous, ranked, rank }: RankRowInput): RankRowText {
  if (finish === "guest") return SIGN_IN;
  if (finish === "failed") return { pos: "—", label: "couldn’t save the result · try again", tap: "retry" };
  if (finish !== "saved") return { pos: "…", label: "saving result", tap: null };
  if (anonymous) {
    if (ranked && rank && typeof rank === "object") {
      return { pos: `#${rank.position}`, label: `of ${rank.total} today · sign in to appear on the board`, tap: "sign-in" };
    }
    return SIGN_IN;
  }
  if (!ranked) return { pos: "—", label: "unranked: played signed out", tap: "board" };
  if (rank && typeof rank === "object") return { pos: `#${rank.position}`, label: `of ${rank.total} today`, tap: "board" };
  if (rank === "none") return { pos: "Saved", label: "on today’s leaderboard", tap: "board" };
  return { pos: "…", label: "ranking", tap: "board" };
}
