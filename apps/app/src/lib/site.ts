import * as WebBrowser from 'expo-web-browser';

/**
 * The public website, for share links and the pages the app doesn't carry
 * (About, Method, Privacy, Terms, Changelog). EXPO_PUBLIC_SITE_URL overrides
 * it, e.g. for staging. Pages open in the in-app browser.
 */
export const SITE_URL = (process.env.EXPO_PUBLIC_SITE_URL ?? 'https://madeof.app').replace(/\/$/, '');

/** A canonical public URL on the site, e.g. `siteUrl('/i/bread')`. */
export const siteUrl = (path: string) => `${SITE_URL}${path}`;

/** Open a site page (or any https URL) in the in-app browser. */
export function openWeb(urlOrPath: string) {
  const url = /^https?:\/\//.test(urlOrPath) ? urlOrPath : siteUrl(urlOrPath);
  return WebBrowser.openBrowserAsync(url).catch(() => undefined);
}
