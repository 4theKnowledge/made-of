/**
 * The drop-target preview and item mastery (T-0645: moved from the web's
 * board-parts/types so the app and the server's affordances share them).
 */

import type { GameState } from "./engine";
import { matchAt, matchOn } from "./match";
import type { ThemeBundle } from "./bundle";
import type { CombineRecipe } from "../types";

/** Per-cell preview when a tray tile is selected. Mirrors cbPreview from
 *  the prototype. Each entry is either a found output to render as a ghost
 *  on an empty cell, or an "on" marker for a valid drop-on-top target. */
export interface Preview {
  /** Output id if we have one to show (found alternatives only). */
  out?: string;
  /** True for drop-on-top targets. */
  on?: boolean;
  /** How many *known* alternatives exist for this recipe signature (for the
   *  +N badge). Counts only outputs the player has already unlocked — so the
   *  badge never leaks "there are 3 possibilities here" when the player can
   *  only see 1 of them. */
  n?: number;
}

export function computePreview(
  bundle: ThemeBundle,
  state: GameState,
  selected:
    | { source: "tray" | "hold"; slot: number }
    | { source: "board"; cell: number }
    | null,
  extraKnown: Iterable<string>,
): Map<number, Preview> {
  const out = new Map<number, Preview>();
  if (selected == null) return out;
  let x: string | null = null;
  // When the selected tile sits on the board (move helper tap-select), we
  // need to look at matches as if the source cell were already empty — the
  // engine vacates it before testing combines. Otherwise adjacency through
  // the source cell is both missed (the vacated-neighbour case) and the
  // source cell itself would spuriously appear as a destination.
  let board = state.board;
  let skipCell: number | null = null;
  if (selected.source === "board") {
    const tile = state.board[selected.cell];
    if (tile == null) return out;
    x = tile;
    board = state.board.slice();
    board[selected.cell] = null;
    skipCell = selected.cell;
  } else {
    const src = selected.source === "hold" ? state.hold : state.tray;
    x = src[selected.slot];
  }
  if (x == null) return out;
  // "Known" = anything found this game or anywhere in the player's lifetime
  // collection. Signed-out players will see the latter as empty.
  const found = new Set(state.found);
  for (const id of extraKnown) found.add(id);
  const altsOf = (r: CombineRecipe): CombineRecipe[] => {
    const key = [...r.all].sort().join("+");
    return bundle.sameIngredients.get(key) ?? [r];
  };
  const knownAlt = (r: CombineRecipe): CombineRecipe | null => {
    const alts = altsOf(r);
    return alts.find((q) => found.has(q.out)) ?? null;
  };
  const knownAltsCount = (r: CombineRecipe): number => {
    let n = 0;
    for (const q of altsOf(r)) if (found.has(q.out)) n++;
    return n;
  };
  for (let i = 0; i < board.length; i++) {
    if (i === skipCell) continue;
    const v = board[i];
    if (v) {
      const m = matchOn(bundle, board, i, x, state.n);
      if (!m) continue;
      const k = knownAlt(m.recipe);
      if (k) out.set(i, { out: k.out, on: true, n: knownAltsCount(m.recipe) });
      // Recipe matches but no alternative output is known — leave the cell
      // silent. Signalling "something happens here" would trivialise the
      // hunt for unknown terminals; a follow-up task may expose this as an
      // opt-in (default off).
    }
  }
  for (let i = 0; i < board.length; i++) {
    if (i === skipCell) continue;
    if (board[i]) continue;
    const m = matchAt(bundle, board, i, x, state.n);
    if (!m) continue;
    const k = knownAlt(m.recipe);
    if (k) out.set(i, { out: k.out, n: knownAltsCount(m.recipe) });
  }
  return out;
}

/** Mastery accounting for a single item. `made` is the sig count the player
 *  has actually produced; `available` is the count of recipe variants whose
 *  ingredients are all known to the player (so admins adding an upstream
 *  variant can't retroactively drop mastery, and we never surface a count
 *  that references ingredients the player hasn't seen). `mastered` means
 *  there is at least one path and the player has made all visible ones. */
export interface MasteryInfo {
  made: number;
  available: number;
  mastered: boolean;
}

/** Compute mastery for `itemId` given the player's known ingredient set and
 *  the recipe signatures they've produced. See `MasteryInfo` for shape. */
export function computeMastery(
  bundle: ThemeBundle,
  itemId: string,
  known: ReadonlySet<string>,
  madeSignatures: ReadonlySet<string>,
): MasteryInfo {
  // Collect every variant whose ingredients are all known or base. Dedupe by
  // sorted-ingredient signature — alt-output variants share the same sig
  // (and would otherwise be double-counted here).
  const availableSigs = new Set<string>();
  for (const r of bundle.recipes) {
    if (r.out !== itemId) continue;
    if (!r.all.every((pid) => known.has(pid) || bundle.base.includes(pid))) {
      continue;
    }
    availableSigs.add([...r.all].sort().join("+"));
  }
  let made = 0;
  for (const sig of availableSigs) if (madeSignatures.has(sig)) made++;
  const available = availableSigs.size;
  return { made, available, mastered: available > 0 && made === available };
}

