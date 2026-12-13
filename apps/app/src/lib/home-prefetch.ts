import { api } from '@/lib/api';
import { localDayKey } from '@/screens/link/game';

/**
 * Play's data, asked for while the splash is still up (T-0673), so Play
 * opens with its starters, badges and streaks instead of popping them in.
 * The root layout starts it and holds the splash until it settles (capped);
 * Play takes the answer once. A refresh or a new day fetches afresh.
 */
type Home = Awaited<ReturnType<typeof api.home>>;

let pending: { day: string; promise: Promise<Home> } | null = null;

/** Start Play's request now. Returns a promise that settles (never rejects) when it answers. */
export function prefetchHome(): Promise<void> {
  const day = localDayKey();
  const promise = api.home(day);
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
  return api.home(day);
}
