/**
 * The version gate (runbook Phase 3, T-0578). Native builds lag behind
 * deploys, so on launch and on resume the app asks `GET /api/version` for
 * the server's Combine `engineVersion` and the oldest `minAppVersion` it
 * still serves:
 *
 * - below `minAppVersion`: a blocking "Update Made Of" screen (store
 *   update; a change old builds can't take over the air);
 * - an `engineVersion` other than this build's (`APP_ENGINE_VERSION`):
 *   check for an EAS Update and, when there is one, fetch it and reload.
 *   Engine changes are JS-only, so they ship over the air.
 *
 * The update half is a no-op wherever expo-updates is off: Expo Go,
 * development builds, the web harness, and any build made before EAS
 * Update is configured (`Updates.isEnabled` is false without an updates
 * URL). A failed check never blocks play.
 */
import * as Application from 'expo-application';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Updates from 'expo-updates';
import { Platform } from 'react-native';

import { api } from '@/lib/api';
import { APP_ENGINE_VERSION } from '@/lib/engine-version';

/**
 * This build's version, as app.json's `version`. A store build reports
 * its native version (CFBundleShortVersionString / versionName); Expo Go
 * would report Expo Go's own, so there (and on web) the manifest's.
 */
export function appVersion(): string | null {
  const manifest = Constants.expoConfig?.version ?? null;
  if (Platform.OS === 'web' || Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return manifest;
  return Application.nativeApplicationVersion ?? manifest;
}

/** True when dotted version `a` is lower than `b` (missing parts are 0). */
export function isOlder(a: string, b: string): boolean {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}

export type GateVerdict = 'ok' | 'update-required';

/** Whether EAS Update can run here at all. */
const updatesOn = () => Platform.OS !== 'web' && !__DEV__ && Updates.isEnabled;

/** Engines we've already looked for an update for, this launch: one try
 *  each, so a published update without the new engine can't loop. */
const tried = new Set<number>();

/** Look for an EAS Update and apply it (reloads the app when there's one). */
async function pullUpdate(serverEngine: number): Promise<void> {
  if (!updatesOn() || tried.has(serverEngine)) return;
  tried.add(serverEngine);
  try {
    const check = await Updates.checkForUpdateAsync();
    if (!check.isAvailable) return;
    const fetched = await Updates.fetchUpdateAsync();
    if (fetched.isNew) await Updates.reloadAsync();
  } catch (e) {
    console.warn('[version-gate] update check failed', e);
  }
}

/**
 * Ask the server, act on the answer. Resolves `update-required` only when
 * the server says this build is too old; any failure is `ok`.
 */
export async function checkVersion(): Promise<GateVerdict> {
  let info;
  try {
    info = await api.version();
  } catch {
    return 'ok';
  }
  const mine = appVersion();
  if (mine && isOlder(mine, info.minAppVersion)) return 'update-required';
  if (info.engineVersion !== APP_ENGINE_VERSION) await pullUpdate(info.engineVersion);
  return 'ok';
}
