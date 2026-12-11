/**
 * Admin in the app (runbook Phase 4b, D16). Shared by every admin screen.
 *
 * - `useIsAdmin()`: show admin entries only to admin accounts. The server is
 *   the gate (every /api/admin/* route checks the role, T-0583); this only
 *   hides what the server already blocks.
 * - `adminGet(path)`: a read. Never cached on the device (no MMKV, no disk).
 * - `adminWrite(method, path, body)`: a write. Runs the step-up first (a
 *   fresh Face ID / passcode check, Phase 4b step 2), then sends.
 * - `stepUp()`: the local check, then POST /api/admin/step-up (T-0603). The
 *   server refuses app admin writes without a step-up in the last 5 minutes
 *   (403 `step_up_required`); the app re-asks after 4.5, in memory only, so
 *   a burst of edits asks once. Nothing admin-related goes to disk.
 */
import { Platform } from 'react-native';

import { apiBase } from '@/lib/api';
import { apiFetch } from '@/lib/cookies';
import { useSession } from '@/lib/session';

export function useIsAdmin(): boolean {
  return useSession().user?.role === 'admin';
}

export class AdminError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** The parsed error body, for routes that send detail (e.g. unreachable item ids). */
    readonly body?: unknown,
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await apiFetch(`${apiBase()}${path}`, {
    method,
    headers: { accept: 'application/json', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new AdminError(res.status, 'bad_response', 'The server sent something unexpected.');
  }
  if (!res.ok) {
    const err = data as { error?: string; message?: string } | null;
    const code = err?.error ?? `http_${res.status}`;
    // The server's own explanation when it sends one (the daily routes do).
    throw new AdminError(res.status, code, typeof err?.message === 'string' && err.message ? err.message : code, data);
  }
  return data as T;
}

export function adminGet<T>(path: string): Promise<T> {
  return call<T>('GET', path);
}

type LocalAuth = typeof import('expo-local-authentication');
let localAuth: LocalAuth | null | undefined;

/**
 * expo-local-authentication, or null when this build doesn't carry its
 * native module (store builds from before T-0603). Loaded on first use, never
 * at import, so reads keep working on those builds and only writes fail.
 */
function loadLocalAuth(): LocalAuth | null {
  if (localAuth !== undefined) return localAuth;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { requireOptionalNativeModule } = require('expo') as typeof import('expo');
    localAuth = requireOptionalNativeModule('ExpoLocalAuthentication')
      ? // eslint-disable-next-line @typescript-eslint/no-require-imports
        (require('expo-local-authentication') as LocalAuth)
      : null;
  } catch {
    localAuth = null;
  }
  return localAuth;
}

/** Re-ask a little before the server's 5-minute window closes. */
const STEP_UP_CACHE_MS = 4.5 * 60_000;
let steppedUpAt = 0;
let inFlight: Promise<void> | null = null;

/** Why a local check failed, in words for the toast. */
function checkFailed(error: string | undefined): AdminError {
  if (error === 'user_cancel' || error === 'system_cancel' || error === 'app_cancel') {
    return new AdminError(0, 'step_up_cancelled', 'Admin change cancelled.');
  }
  if (error === 'not_enrolled' || error === 'passcode_not_set' || error === 'not_available') {
    return new AdminError(0, 'step_up_unavailable', 'Set a passcode on this phone to make admin changes.');
  }
  return new AdminError(0, 'step_up_failed', 'Couldn’t confirm it’s you. Try again.');
}

async function runStepUp(): Promise<void> {
  const auth = loadLocalAuth();
  if (!auth) throw new AdminError(0, 'step_up_unavailable', 'Admin changes need the latest app build.');
  const result = await auth.authenticateAsync({
    promptMessage: 'Confirm admin change',
    cancelLabel: 'Cancel',
    // Biometrics, with the phone's passcode as the fallback.
    disableDeviceFallback: false,
  });
  if (!result.success) throw checkFailed(result.error);
  await call<{ ok: true; expiresAt: string }>('POST', '/api/admin/step-up', {});
  steppedUpAt = Date.now();
}

/**
 * The step-up before an admin write: Face ID, fingerprint or the passcode,
 * then the server records it for this session. Asks at most once per 4.5
 * minutes, and once for writes that arrive together. The web harness skips
 * it (the server only asks the app, which marks its requests).
 */
export async function stepUp(): Promise<void> {
  if (Platform.OS === 'web') return;
  if (Date.now() - steppedUpAt < STEP_UP_CACHE_MS) return;
  inFlight ??= runStepUp().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** A write: step up, send; if the server says the step-up is stale, step up again and retry once. */
export async function adminWrite<T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  await stepUp();
  try {
    return await call<T>(method, path, body);
  } catch (e) {
    if (!(e instanceof AdminError && e.status === 403 && e.code === 'step_up_required')) throw e;
    steppedUpAt = 0;
    await stepUp();
    return call<T>(method, path, body);
  }
}
