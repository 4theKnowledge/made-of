import { useCallback, useEffect, useState } from 'react';

import { useAuthEpoch } from '@/lib/session';

interface Settled<T> {
  key: string;
  depsKey: string;
  data: T | null;
  error: Error | null;
}

/**
 * Minimal loader for the shell; React Query replaces it in Phase 4.
 * State is only set from the promise, keyed by the request, so a result
 * for old deps is never shown as current. `retry` refetches; while it runs,
 * `refreshing` is true and the previous result stays on screen.
 */
export function useFetch<T>(load: () => Promise<T>, deps: unknown[]) {
  const [tick, setTick] = useState(0);
  const retry = useCallback(() => setTick((t) => t + 1), []);
  const depsKey = JSON.stringify(deps);
  // A sign-in or sign-out refetches, keeping the old result on screen meanwhile.
  const key = `${depsKey}#${tick}#${useAuthEpoch()}`;
  const [settled, setSettled] = useState<Settled<T> | null>(null);

  useEffect(() => {
    let live = true;
    load().then(
      (data) => live && setSettled({ key, depsKey, data, error: null }),
      (error: Error) => live && setSettled({ key, depsKey, data: null, error }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const current = settled?.key === key ? settled : null;
  // A refresh (retry) keeps showing the last result for the same request
  // until the new one lands; new deps never show the old request's data.
  const stale = !current && settled?.depsKey === depsKey ? settled : null;
  const shown = current ?? stale;
  return {
    data: shown?.data ?? null,
    error: shown?.error ?? null,
    loading: shown == null,
    refreshing: stale != null,
    retry,
  };
}
