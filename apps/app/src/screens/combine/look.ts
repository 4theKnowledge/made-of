import { useSyncExternalStore } from 'react';
import { Easing, makeMutable, withRepeat, withTiming, type SharedValue } from 'react-native-reanimated';

import { getSettings, useSettings } from '@/lib/settings';

import { lookFor, type TileLook } from '../../../../../packages/core/src/combine/looks';

export { JIGSAW_DEPTH, jigsawEdges, jigsawPath, lookFx, lookPalette, mosaicLead, mosaicPanes, mosaicShades, phaseFor, tierStyle, tiltFor, type LookFx, type LookTier, type TierStyle } from '../../../../../packages/core/src/combine/looks';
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
const listeners = new Set<() => void>();
export function openLookSheet(): void {
  open = true;
  for (const l of listeners) l();
}
export function closeLookSheet(): void {
  open = false;
  for (const l of listeners) l();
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
