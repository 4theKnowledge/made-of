import { useCallback, useEffect, useState } from 'react';

interface Settled<T> {
  key: string;
  data: T | null;
  error: Error | null;
}

/**
 * Minimal loader for the shell; React Query replaces it in Phase 4.
 * State is only set from the promise, keyed by the request, so a result
 * for old deps is never shown as current.
 */
export function useFetch<T>(load: () => Promise<T>, deps: unknown[]) {
  const [tick, setTick] = useState(0);
  const retry = useCallback(() => setTick((t) => t + 1), []);
  const key = JSON.stringify([...deps, tick]);
  const [settled, setSettled] = useState<Settled<T> | null>(null);

  useEffect(() => {
    let live = true;
    load().then(
      (data) => live && setSettled({ key, data, error: null }),
      (error: Error) => live && setSettled({ key, data: null, error }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const current = settled?.key === key ? settled : null;
  return { data: current?.data ?? null, error: current?.error ?? null, loading: current == null, retry };
}
