import { api } from '@/lib/api';
import { preloadKindPictograms, primeItemPictograms } from '@/lib/pictograms';
import { localDayKey } from '@/screens/link/game';

/**
 * Play's data, asked for while the splash is still up (T-0673), so Play
 * opens with its Explore card, badges and streaks instead of popping them in.
 * The root layout starts it and holds the splash until it settles (capped);
 * Play takes the answer once. A refresh or a new day fetches afresh.
 */
type Home = Awaited<ReturnType<typeof api.home>>;

let pending: { day: string; promise: Promise<Home> } | null = null;

/**
 * Ask for Play's data, and seed the pictogram cache with Explore today's
 * picks as it lands (T-0712), so "Suggest a different item" shows each
 * pick's art at once instead of its letter tile while the art loads.
 * Picks without art of their own start loading their kind's.
 */
function fetchHome(day: string): Promise<Home> {
  return api.home(day).then((h) => {
    const picks = h.explore ?? [];
    const own = picks.flatMap((p) => (p.pictogram === undefined ? [] : [{ name: p.name, pictogram: p.pictogram }]));
    primeItemPictograms(own);
    // Elements draw their symbol, never art.
    preloadKindPictograms(picks.flatMap((p) => (p.pictogram || p.symbol != null ? [] : [p.kind])));
    return h;
  });
}

/** Start Play's request now. Returns a promise that settles (never rejects) when it answers. */
export function prefetchHome(): Promise<void> {
  const day = localDayKey();
  const promise = fetchHome(day);
  pending = { day, promise };
  return promise.then(
    () => undefined,
    () => undefined,
  );
}

/** Play's loader: the prefetched answer for this day if there is one (once), else a fresh request. */
export function takeHome(day: string): Promise<Home> {
  if (pending?.day === day) {
    const { promise } = pending;
    pending = null;
    return promise;
  }
  return fetchHome(day);
}
