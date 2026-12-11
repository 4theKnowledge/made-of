import { getCookie, getSetCookie, storageAdapter } from '@better-auth/expo/client';
import * as Linking from 'expo-linking';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { deviceStore } from '@/lib/device-store';

/**
 * Cookies for our own API, kept by hand on native (T-0547).
 *
 * Expo Go's fetch doesn't reliably keep or send the platform cookie jar, so
 * a guest's signed `madeof_anon` cookie from /api/combine/runs/start never
 * came back on the next move (401 "no identity"). Like @better-auth/expo:
 * on native, read Set-Cookie off each response, keep the cookies in the
 * device store, and send them as an explicit `cookie` header with
 * `credentials: 'omit'` (so iOS doesn't swap in its own jar). The dev proxy
 * also copies Set-Cookie into `x-set-cookie` (a JSON array), because React
 * Native can fold several Set-Cookie headers into one or hide them.
 * Web keeps the browser's jar: `credentials: 'include'`.
 *
 * Sessions (T-0577) are kept apart, in the secure store (Keychain on iOS,
 * Keystore on Android) under the key @better-auth/expo's client uses
 * (`madeof_cookie`), so the auth client (lib/auth-client.ts) and every other
 * call share one session. The device-store jar keeps the rest (the guest's
 * `madeof_anon`). Only ever sent to `apiBase()`.
 */

const KEY = 'api.cookies.v1';

/** The header that marks the app's requests (the server's APP_CLIENT_HEADER, src/lib/admin-guard.ts). */
export const APP_CLIENT_HEADER = 'x-made-of-client';

type Jar = Record<string, { value: string; expires?: number }>;

const native = Platform.OS !== 'web';

/** The secure-store key and cookie prefix the auth client uses (lib/auth-client.ts). */
export const SESSION_STORAGE_PREFIX = 'madeof';
export const SESSION_COOKIE_PREFIX = 'madeof';
const SESSION_KEY = `${SESSION_STORAGE_PREFIX}_cookie`;
/** Better Auth's cookies: `madeof.session_token` (and `__Secure-` in production). */
const isSessionCookie = (name: string) => name.replace(/^__Secure-/, '').startsWith(`${SESSION_COOKIE_PREFIX}.`);

/** Chunked, queued access to the secure store, as @better-auth/expo does it (same store object, same queue). */
const secure = native ? storageAdapter(SecureStore) : null;

async function sessionJson(): Promise<string | null> {
  try {
    return (await secure?.getItemAsync(SESSION_KEY)) ?? null;
  } catch {
    return null;
  }
}

/** The session part of the `cookie` header, or '' (native only). */
async function sessionCookie(): Promise<string> {
  return native ? getCookie((await sessionJson()) ?? '{}') : '';
}

const sessionListeners = new Set<() => void>();
/** Called when a response changes the session cookie outside the auth client (lib/session.ts reloads). */
export function onSessionCookieChange(l: () => void): () => void {
  sessionListeners.add(l);
  return () => sessionListeners.delete(l);
}

/** Save Set-Cookie lines for Better Auth's cookies into the secure store. */
async function rememberSession(lines: string[]) {
  if (!secure || lines.length === 0) return;
  const prev = await sessionJson();
  const next = getSetCookie(lines.join(', '), prev ?? undefined);
  if (next === prev) return;
  await secure.setItemAsync(SESSION_KEY, next);
  const token = (json: string | null) => {
    try {
      const all = JSON.parse(json ?? '{}') as Record<string, { value?: string }>;
      return Object.entries(all).find(([k]) => k.includes('session_token'))?.[1]?.value ?? null;
    } catch {
      return null;
    }
  };
  if (token(prev) !== token(next)) for (const l of sessionListeners) l();
}

let migrated = false;
/** Once: a session cookie the jar held from before (Dev sign in) moves to the secure store. */
async function migrateSession() {
  if (migrated || !native) return;
  migrated = true;
  const held = Object.entries(current()).filter(([name]) => isSessionCookie(name));
  if (held.length === 0) return;
  const lines = held.map(([name, c]) => `${name}=${c.value}${c.expires ? `; Expires=${new Date(c.expires).toUTCString()}` : ''}`);
  const next = { ...current() };
  for (const [name] of held) delete next[name];
  jar = next;
  deviceStore.set(KEY, JSON.stringify(next));
  await rememberSession(lines);
}

/** The origin the app speaks as (`madeof://`, or exp:// in Expo Go); the server's expo plugin trusts it. */
const appOrigin = () => Linking.createURL('');

/** A first-play hook (lib/session.ts): makes the guest account before the first game request. */
let beforePlay: ((path: string) => Promise<void>) | null = null;
export function setBeforePlay(hook: (path: string) => Promise<void>) {
  beforePlay = hook;
}
/** Requests that start or make a move in a game: the player's first play. */
const PLAY = /^\/api\/(combine\/runs\/start|link\/(move|hint|giveup|freeplay\/start))$/;

function load(): Jar {
  try {
    return JSON.parse(deviceStore.get(KEY) ?? '{}') as Jar;
  } catch {
    return {};
  }
}

let jar: Jar | null = null;

function current(): Jar {
  jar ??= load();
  const now = Date.now();
  for (const [name, c] of Object.entries(jar)) if (c.expires != null && c.expires <= now) delete jar[name];
  return jar;
}

/** The `cookie` request header for what we hold (the jar, then the session), or null. */
export async function cookieHeader(): Promise<string | null> {
  await migrateSession();
  const pairs = Object.entries(current()).map(([name, c]) => `${name}=${c.value}`);
  const session = await sessionCookie();
  if (session) pairs.push(session);
  return pairs.length ? pairs.join('; ') : null;
}

/** True when the jar holds a pre-account guest cookie (`madeof_anon`) to adopt. */
export function hasGuestCookie(): boolean {
  return native ? 'madeof_anon' in current() : false;
}

/** One Set-Cookie line into the jar: a new value, or a deletion. */
function take(line: string, into: Jar) {
  const [pair, ...attrs] = line.split(';');
  const eq = pair.indexOf('=');
  if (eq <= 0) return;
  const name = pair.slice(0, eq).trim();
  const value = pair.slice(eq + 1).trim();
  let expires: number | undefined;
  for (const attr of attrs) {
    const [k, ...v] = attr.split('=');
    const key = k.trim().toLowerCase();
    const val = v.join('=').trim();
    if (key === 'max-age') expires = Date.now() + Number(val) * 1000;
    else if (key === 'expires' && expires === undefined) {
      const t = Date.parse(val);
      if (!Number.isNaN(t)) expires = t;
    }
  }
  if (!value || (expires !== undefined && expires <= Date.now())) delete into[name];
  else into[name] = expires === undefined ? { value } : { value, expires };
}

/** Set-Cookie lines from a response: the proxy's JSON copy, else the header itself. */
function setCookieLines(res: Response): string[] {
  const copy = res.headers.get('x-set-cookie');
  if (copy) {
    try {
      const lines = JSON.parse(copy) as unknown;
      if (Array.isArray(lines)) return lines.filter((l): l is string => typeof l === 'string');
    } catch {
      // fall through to the raw header
    }
  }
  const raw = res.headers.get('set-cookie');
  // Folded headers are joined with ", "; split only where a new `name=` starts
  // (an Expires date's comma is followed by a day number, not a name).
  return raw ? raw.split(/,(?=\s*[A-Za-z0-9!#$%&'*+.^_`|~-]+=)/) : [];
}

/** Keep a response's cookies: Better Auth's in the secure store, the rest in the jar. */
export async function remember(res: Response) {
  if (!native) return;
  const lines = setCookieLines(res);
  if (lines.length === 0) return;
  const session = lines.filter((l) => isSessionCookie(l.slice(0, l.indexOf('=')).trim()));
  const rest = lines.filter((l) => !session.includes(l));
  if (rest.length) {
    const next = { ...current() };
    for (const line of rest) take(line, next);
    jar = next;
    deviceStore.set(KEY, JSON.stringify(next));
  }
  await rememberSession(session);
}

/**
 * `fetch` for our API. Native: sends and keeps cookies by hand. Web: the
 * browser's jar. Use it for every call to `apiBase()`.
 */
export async function apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const path = pathOf(url);
  if (beforePlay && PLAY.test(path)) await beforePlay(path);
  if (!native) return fetch(url, { ...init, credentials: 'include' });
  const headers = new Headers(init.headers);
  // Marks the native app's requests: the server asks a fresh step-up (Face ID
  // or passcode) before admin writes from the app, not from the website
  // (T-0603). Native only: the web harness is a browser.
  headers.set(APP_CLIENT_HEADER, 'app');
  // Better Auth checks the origin of cookie-carrying writes; native fetch
  // sends none. The server's expo plugin takes this instead (the dev proxy
  // also stands in for it).
  if (path.startsWith('/api/auth/') && !headers.has('expo-origin')) headers.set('expo-origin', appOrigin());
  const cookie = await cookieHeader();
  if (cookie) {
    headers.set('cookie', cookie);
    // Some native fetch implementations drop a hand-set Cookie header (it's a
    // forbidden header in the Fetch spec). The dev proxy turns this back into
    // a Cookie header; the API server will read it directly in Phase 3.
    headers.set('x-cookie', cookie);
  }
  const res = await fetch(url, { ...init, headers, credentials: 'omit' });
  await remember(res);
  // Redirected off the API (an older server's stealth gate sends signed-out
  // requests to the sign-in page): that's a 401, not data. The release client
  // would otherwise hand the HTML page to a screen as its data (T-0595).
  if (res.redirected && path && !pathOf(res.url)) {
    return new Response(JSON.stringify({ error: 'sign_in_required' }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    });
  }
  return res;
}

function pathOf(url: string): string {
  const start = url.indexOf('/api/');
  if (start < 0) return '';
  const end = url.slice(start).search(/[?#]/);
  return end < 0 ? url.slice(start) : url.slice(start, start + end);
}

/**
 * Forget the session on this device (native only; the web's jar is the
 * browser's): the secure store's session cookies, and any left in the jar.
 * The guest's `madeof_anon` stays (T-0559).
 */
export async function forgetSession() {
  if (!native) return;
  const next = { ...current() };
  for (const name of Object.keys(next)) if (isSessionCookie(name)) delete next[name];
  jar = next;
  deviceStore.set(KEY, JSON.stringify(next));
  await secure?.setItemAsync(SESSION_KEY, '{}');
}
