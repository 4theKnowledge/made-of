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
 * Sessions (Phase 3) ride the same jar. Only ever sent to `apiBase()`.
 */

const KEY = 'api.cookies.v1';

type Jar = Record<string, { value: string; expires?: number }>;

const native = Platform.OS !== 'web';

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

/** The `cookie` request header for what we hold, or null. */
export function cookieHeader(): string | null {
  const pairs = Object.entries(current()).map(([name, c]) => `${name}=${c.value}`);
  return pairs.length ? pairs.join('; ') : null;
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

function remember(res: Response) {
  const lines = setCookieLines(res);
  if (lines.length === 0) return;
  const next = { ...current() };
  for (const line of lines) take(line, next);
  jar = next;
  deviceStore.set(KEY, JSON.stringify(next));
}

/**
 * `fetch` for our API. Native: sends and keeps cookies by hand. Web: the
 * browser's jar. Use it for every call to `apiBase()`.
 */
export async function apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  if (!native) return fetch(url, { ...init, credentials: 'include' });
  const headers = new Headers(init.headers);
  const cookie = cookieHeader();
  if (cookie) {
    headers.set('cookie', cookie);
    // Some native fetch implementations drop a hand-set Cookie header (it's a
    // forbidden header in the Fetch spec). The dev proxy turns this back into
    // a Cookie header; the API server will read it directly in Phase 3.
    headers.set('x-cookie', cookie);
  }
  const res = await fetch(url, { ...init, headers, credentials: 'omit' });
  remember(res);
  return res;
}

/**
 * Drop the held cookies whose names start with `prefix` (native only; the
 * web's jar is the browser's). Sign-out uses it for the session cookies
 * (`madeof.`), leaving the guest's `madeof_anon` in place (T-0559).
 */
export function forgetCookies(prefix: string) {
  if (!native) return;
  const next = { ...current() };
  for (const name of Object.keys(next)) if (name.startsWith(prefix)) delete next[name];
  jar = next;
  deviceStore.set(KEY, JSON.stringify(next));
}
