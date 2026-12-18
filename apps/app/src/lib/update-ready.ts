/**
 * An EAS Update that has finished downloading (T-0837). Without this a
 * player got an update only on the second cold start: expo-updates fetches
 * it at launch and runs it on the next one. The version gate calls
 * `lookForUpdate()` at launch and on foreground; once a new update is on
 * the device, `useUpdateReady()` turns true and the update banner offers a
 * restart (`restartNow`). Ignored, the update still runs on the next launch.
 *
 * A no-op wherever expo-updates is off: Expo Go, development builds and the
 * web harness. A failed check is silent: an update is a nice-to-have.
 */
import * as Updates from 'expo-updates';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

let ready = false;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

const updatesOn = () => Platform.OS !== 'web' && !__DEV__ && Updates.isEnabled;

function setReady() {
  if (ready) return;
  ready = true;
  for (const l of listeners) l();
}

/** Check for an EAS Update and download it; marks it ready when it's new. */
export function lookForUpdate(): Promise<void> {
  if (!updatesOn() || ready) return Promise.resolve();
  inflight ??= (async () => {
    try {
      const check = await Updates.checkForUpdateAsync();
      if (!check.isAvailable) return;
      const fetched = await Updates.fetchUpdateAsync();
      if (fetched.isNew) setReady();
    } catch (e) {
      console.warn('[update-ready] update check failed', e);
    }
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

/** Restart into the downloaded update. */
export function restartNow(): void {
  void Updates.reloadAsync().catch((e) => console.warn('[update-ready] reload failed', e));
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/**
 * Whether a downloaded update is waiting for a restart: one this module
 * fetched, or one expo-updates fetched by itself at launch (`isUpdatePending`).
 */
export function useUpdateReady(): boolean {
  const fetched = useSyncExternalStore(subscribe, () => ready, () => false);
  const { isUpdatePending } = Updates.useUpdates();
  return fetched || (updatesOn() && isUpdatePending);
}
