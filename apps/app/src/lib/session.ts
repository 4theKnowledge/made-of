import { useSyncExternalStore } from 'react';

import { api, type SessionUser } from '@/lib/api';
import { forgetCookies } from '@/lib/cookies';
import { deviceStore } from '@/lib/device-store';

/**
 * Who's signed in, shared by every screen (Account, the leaderboard's "You",
 * feedback's recipe suggestions). Read from Better Auth's get-session with
 * the cookies the app holds (lib/cookies.ts); null when signed out.
 *
 * The app has no sign-in screen of its own until mobile auth (runbook
 * Phase 3). A session arrives today only through development's Dev sign-in,
 * or on the web harness from the website's cookies.
 */
type State = { status: 'loading' | 'ready' | 'error'; user: SessionUser | null };

let state: State = { status: 'loading', user: null };
let inflight: Promise<void> | null = null;
let started = false;
const listeners = new Set<() => void>();

function set(next: State) {
  state = next;
  for (const l of listeners) l();
}

/** Re-read the session from the server (pull-to-refresh, after sign-in or sign-out). */
export function refreshSession(): Promise<void> {
  started = true;
  inflight ??= api
    .session()
    .then(
      (user) => {
        set({ status: 'ready', user });
        if (user) syncTimezone(user.id);
      },
      // Keep whoever we last knew; the screen can offer a retry.
      () => set({ status: 'error', user: state.user }),
    )
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

const TZ_KEY = 'madeof:tz';

/**
 * The web's TimezoneSync: send this device's IANA zone when a signed-in
 * player's zone changes, so the daily reminder lands at a sensible local
 * time. One small POST per user per device, plus one after travel.
 */
function syncTimezone(userId: string) {
  let tz: string;
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return;
  }
  if (!tz) return;
  const marker = `${userId}|${tz}`;
  if (deviceStore.get(TZ_KEY) === marker) return;
  api.setTimezone(tz).then(
    () => deviceStore.set(TZ_KEY, marker),
    () => undefined,
  );
}

/** Sign out: tell the server, then forget the session cookies on this device either way. */
export async function signOut(): Promise<void> {
  await api.signOut().catch(() => undefined);
  forgetCookies('madeof.');
  set({ status: 'ready', user: null });
}

/** After the account is deleted the server has cleared the session; mirror that here. */
export function forgetSession() {
  forgetCookies('madeof.');
  set({ status: 'ready', user: null });
}

function subscribe(l: () => void) {
  listeners.add(l);
  if (!started) void refreshSession();
  return () => {
    listeners.delete(l);
  };
}

const SERVER: State = { status: 'loading', user: null };

export function useSession(): State {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => SERVER,
  );
}
