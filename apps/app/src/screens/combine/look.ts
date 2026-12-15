import { useSyncExternalStore } from 'react';
import { Easing, makeMutable, withRepeat, withTiming, type SharedValue } from 'react-native-reanimated';

import { getSettings, useSettings } from '@/lib/settings';

import { lookFor, type TileLook } from '../../../../../packages/core/src/combine/looks';

export { boardEdges, boardJoins, fitSize, JIGSAW_DEPTH, studHeight, jigsawEdges, neighbourMask, SIDE_E, SIDE_N, SIDE_S, SIDE_W, jigsawPath, lookFx, lookPalette, mosaicLead, mosaicPanes, mosaicShades, phaseFor, tierStyle, tiltFor, type LookFx, type LookTier, type TierStyle } from '../../../../../packages/core/src/combine/looks';
export type { TileLook };

/** Classic, for pictograms on frames a look doesn't draw. */
export const CLASSIC_LOOK: TileLook = lookFor('classic');

/**
 * The player's Combine look (T-0797), from the device settings. Every tile
 * Combine draws reads it (TileFace and the places that paint an item's
 * tier), so a pick in the Look sheet restyles the board at once.
 */
export function useTileLook(): TileLook {
  return lookFor(useSettings().tileLook);
}

/** The current look outside React. */
export function currentLook(): TileLook {
  return lookFor(getSettings().tileLook);
}

/** Open/close state for the Look sheet (LookHost renders it). */
let open = false;
let pending: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
function setOpen(v: boolean) {
  open = v;
  for (const l of listeners) l();
}
/** Open the Look sheet; `afterMs` waits for a closing sheet to go first (two native sheets can't overlap). */
export function openLookSheet(afterMs = 0): void {
  if (pending) clearTimeout(pending);
  pending = null;
  if (afterMs <= 0) return setOpen(true);
  pending = setTimeout(() => {
    pending = null;
    setOpen(true);
  }, afterMs);
}
export function closeLookSheet(): void {
  if (pending) clearTimeout(pending);
  pending = null;
  setOpen(false);
}
export function useLookSheetOpen(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => open,
    () => false,
  );
}

/**
 * One clock for every tile's foil sheen (T-0798, Holo): 0..1 every SHEEN_MS, started the
 * first time a sheen mounts. Tiles read it with their own phase, so they shine in turn.
 */
export const SHEEN_MS = 3600;
let sheenClock: SharedValue<number> | null = null;
export function useSheenClock(): SharedValue<number> {
  if (!sheenClock) {
    sheenClock = makeMutable(0);
    sheenClock.set(withRepeat(withTiming(1, { duration: SHEEN_MS, easing: Easing.linear }), -1, false));
  }
  return sheenClock;
}
