/**
 * Whether Link is switched off for the public. While paused, /link 404s
 * and nothing else advertises it: the reminder email leaves it out
 * (T-0477) and the nav, sitemap and robots don't list it. Flip this, plus
 * the nav/sitemap/robots entries, to bring it back (T-0479).
 */
export const LINK_PAUSED = false;
