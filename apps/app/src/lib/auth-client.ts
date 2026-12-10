import { expoClient } from '@better-auth/expo/client';
import { anonymousClient, emailOTPClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/client';
import * as SecureStore from 'expo-secure-store';

import { apiBase } from '@/lib/api';
import { apiFetch, SESSION_COOKIE_PREFIX, SESSION_STORAGE_PREFIX } from '@/lib/cookies';

/**
 * Better Auth's client for the app (T-0577): email codes, anonymous
 * accounts, sign-out. @better-auth/expo keeps the session cookie in the
 * secure store and sends it by hand with an `expo-origin` the server trusts.
 *
 * Every request goes through `apiFetch` (lib/cookies.ts), so the auth client
 * and the rest of the app share one session store and one cookie jar, and
 * it works the same through the dev proxy (Metro's /api) and straight
 * against the API server once `EXPO_PUBLIC_API_URL` points there.
 *
 * Sign in with Apple, Google and passkeys slot in here later as Better Auth
 * plugins (`signIn.social({ provider, idToken })`, `passkeyClient()`); see
 * the runbook's section 5a.
 */
function baseURL(): string {
  const base = apiBase();
  if (base) return base;
  // The web harness calls its own origin (the dev proxy).
  return typeof window !== 'undefined' ? window.location.origin : 'http://localhost:8081';
}

export const authClient = createAuthClient({
  baseURL: baseURL(),
  basePath: '/api/auth',
  fetchOptions: {
    customFetchImpl: (input, init) => apiFetch(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, init),
  },
  plugins: [
    expoClient({
      scheme: 'madeof',
      storagePrefix: SESSION_STORAGE_PREFIX,
      cookiePrefix: SESSION_COOKIE_PREFIX,
      storage: SecureStore,
      // The app keeps its own session state (lib/session.ts).
      disableCache: true,
    }),
    emailOTPClient(),
    anonymousClient(),
  ],
});

