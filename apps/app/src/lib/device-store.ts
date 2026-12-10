import Storage from 'expo-sqlite/kv-store';

/**
 * Small synchronous key-value store on the device (native: expo-sqlite's
 * kv-store, which ships in Expo Go; web: `device-store.web.ts`). Sync so
 * settings read correctly on the first render, with no loading gate. If
 * we move to a dev build, MMKV (runbook Phase 4) drops in here unchanged.
 */
export const deviceStore = {
  get(key: string): string | null {
    try {
      return Storage.getItemSync(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      Storage.setItemSync(key, value);
    } catch {
      // A failed write only costs persistence; the in-memory value still applies.
    }
  },
};
