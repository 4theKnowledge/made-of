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
] as const;
