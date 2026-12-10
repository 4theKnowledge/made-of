/**
 * The paths apps/server serves that Next proxies to it when SERVER_ORIGIN is
 * set (T-0540), in Next's rewrite `source` syntax. next.config.ts imports
 * this file, so it must stay import-free. Add a route group here in the same
 * change that moves it into apps/server; app.test.ts checks every entry is
 * served.
 */
export const PROXIED_SOURCES = [
  // Read-only items group (routes/items.ts).
  "/api/search",
  "/api/items/:code",
  "/api/items/:code/everything",
  "/api/view/:code",
  "/api/pictograms/item/:name",
  "/api/pictograms/kind/:code",
  // Path and evidence (routes/path-evidence.ts).
  "/api/path",
  "/api/links/:code/evidence",
  // Link (routes/link.ts). Listed one by one: a `/api/link/:path*` source
  // would also send paths the server doesn't serve.
  "/api/link",
  "/api/link/move",
  "/api/link/hint",
  "/api/link/neighbours",
  "/api/link/giveup",
  "/api/link/freeplay/start",
  "/api/link/daily/finish",
  "/api/link/daily/status",
  "/api/link/daily/leaderboard",
] as const;
