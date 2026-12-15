import { useSyncExternalStore } from 'react';

import { getSettings, useSettings } from '@/lib/settings';

import { lookFor, type TileLook } from '../../../../../packages/core/src/combine/looks';

export { tierStyle, tiltFor, type LookTier, type TierStyle } from '../../../../../packages/core/src/combine/looks';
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
