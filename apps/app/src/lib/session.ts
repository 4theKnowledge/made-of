import { useSyncExternalStore } from 'react';

import { api, type SessionUser } from '@/lib/api';
import { authClient } from '@/lib/auth-client';
import { forgetSession as forgetSessionCookies, hasGuestCookie, onSessionCookieChange, setBeforePlay } from '@/lib/cookies';
import { deviceStore } from '@/lib/device-store';

/**
 * Who's playing, shared by every screen (Account, the leaderboard's "You",
 * feedback's recipe suggestions). Read from Better Auth's get-session with
 * the session the app holds (lib/cookies.ts).
 *
 * `user` is a signed-in account only. A guest's silent anonymous account
 * (T-0577, only while the server has ANON_ACCOUNTS_ENABLED=1) shows as
 * `guest: true` with `user: null`, so every "signed in?" check keeps
 * meaning a real account: guests still see the sign-in prompts, and their
 * play still saves on the server.
 */
type State = { status: 'loading' | 'ready' | 'error'; user: SessionUser | null; guest: boolean };

let state: State = { status: 'loading', user: null, guest: false };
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
        const anonymous = (user as { isAnonymous?: boolean } | null)?.isAnonymous === true;
        set({ status: 'ready', user: anonymous ? null : user, guest: anonymous });
        if (user) syncTimezone(user.id);
        // A guest from before accounts (the `madeof_anon` cookie): adopt it
        // on first contact, so their runs move to an account.
        if (!user && hasGuestCookie()) void ensureGuestAccount();
      },
      // Keep whoever we last knew; the screen can offer a retry.
      () => set({ status: 'error', user: state.user, guest: state.guest }),
    )
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

// A response that changed the session (a sign-in, a deleted account) reloads it.
onSessionCookieChange(() => void refreshSession());

/** The server has no anonymous accounts (flag off), or refused one: don't ask again this launch. */
let guestUnavailable = false;
let guestInflight: Promise<void> | null = null;

/**
 * Make the silent guest account if there's no session yet (T-0577): before
 * the first game request (lib/cookies.ts calls this), and on launch for a
 * pre-account guest. A 404 means the server has them switched off; the
 * game then carries on as a cookie guest, as before.
 */
export async function ensureGuestAccount(): Promise<void> {
  if (guestUnavailable) return;
  if (!started || inflight) await refreshSession();
  if (state.user || state.guest || state.status !== 'ready') return;
  guestInflight ??= authClient.signIn
    .anonymous()
    .then(async (r) => {
      if (r.error) {
        // 404 (switched off), 429 (too many from this network), 400 (already
        // one): play on without; a network failure tries again next time.
        if (r.error.status && r.error.status < 500) guestUnavailable = true;
        return;
      }
      await refreshSession();
    })
    .catch(() => undefined)
    .finally(() => {
      guestInflight = null;
    });
  return guestInflight;
}

setBeforePlay(() => ensureGuestAccount());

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

/** Sign out: tell the server, then forget the session on this device either way. */
export async function signOut(): Promise<void> {
  await authClient.signOut().catch(() => undefined);
  await forgetSessionCookies();
  set({ status: 'ready', user: null, guest: false });
  bumpEpoch();
}

/** After the account is deleted the server has cleared the session; mirror that here. */
export function forgetSession() {
  void forgetSessionCookies();
  set({ status: 'ready', user: null, guest: false });
}

/**
 * Bumps when the account changes (sign in, sign out), so screens refetch
 * what they loaded as someone else: data a signed-out device was refused
 * (T-0595) loads as soon as the player signs in.
 */
let epoch = 0;
const epochListeners = new Set<() => void>();
function bumpEpoch() {
  epoch += 1;
  for (const l of epochListeners) l();
}
export function useAuthEpoch(): number {
  return useSyncExternalStore(
    (l) => {
      epochListeners.add(l);
      return () => epochListeners.delete(l);
    },
    () => epoch,
    () => 0,
  );
}

/** After signing in (lib/sign-in.ts): read the new account. */
export async function signedIn(): Promise<void> {
  await refreshSession();
  bumpEpoch();
}

function subscribe(l: () => void) {
  listeners.add(l);
  if (!started) void refreshSession();
  return () => {
    listeners.delete(l);
  };
}

const SERVER: State = { status: 'loading', user: null, guest: false };

export function useSession(): State {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => SERVER,
  );
}
