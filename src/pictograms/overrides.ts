/**
 * Shared, server-safe module for the pictogram override maps.
 *
 * Server: hydrated once per snapshot build via `applyPictogramOverrides`.
 *
 * Client: seeded from the pictogram bundle script (`self.__PICTOS`, see
 * `src/pictograms/bundle.ts`, T-0396) that the root layout loads in
 * <head> before hydration. `seedFromBundle()` copies it in on first use,
 * and again when the bundle's `pictos` event fires (in case a component
 * rendered before the script ran). Lazy per-name fetches only fill in when
 * the bundle never loaded.
 *
 * The maps are pinned to `globalThis`. On the server, Next bundles this
 * module separately for server components (where `live.ts` fills the
 * maps) and for the SSR pass of client components (where `Pictogram`
 * reads them). Module-level maps were two different objects, so SSR
 * rendered every pictogram blank (T-0396). The browser has its own
 * globalThis, filled from the bundle script.
 */

type Globals = typeof globalThis & {
  __madeOfPictos?: { items: Map<string, string>; kinds: Map<string, string> };
};
const g = globalThis as Globals;
g.__madeOfPictos ??= { items: new Map(), kinds: new Map() };

export const itemOverrides = g.__madeOfPictos.items;
export const kindOverrides = g.__madeOfPictos.kinds;

type Bundle = { i: Record<string, string>; k: Record<string, string> };

let seeded = false;

/** Whether the full bundle is loaded into the maps. When true, a missing
 *  item entry means "no item pictogram" and nothing needs fetching. */
export function bundleLoaded(): boolean {
  return seedFromBundle();
}

/** Copy the client bundle into the maps if it has loaded. Returns whether
 *  the maps now hold the full set. Cheap after the first success. */
export function seedFromBundle(): boolean {
  if (seeded) return true;
  if (typeof window === "undefined") return false;
  const b = (globalThis as { __PICTOS?: Bundle }).__PICTOS;
  if (!b) return false;
  for (const [name, svg] of Object.entries(b.i)) itemOverrides.set(name, svg);
  for (const [code, svg] of Object.entries(b.k)) kindOverrides.set(code, svg);
  seeded = true;
  return true;
}

export function applyPictogramOverrides(
  items: Map<string, string>,
  kinds: Map<string, string>,
) {
  itemOverrides.clear();
  for (const [name, svg] of items) itemOverrides.set(name, svg);
  kindOverrides.clear();
  for (const [code, svg] of kinds) kindOverrides.set(code, svg);
}
