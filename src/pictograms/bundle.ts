/**
 * The client pictogram bundle (T-0396): every item and kind pictogram in
 * one small script, served at `/pictograms/<hash>.js` and loaded from the
 * root layout's <head>, so the browser's override maps are filled before
 * React hydrates. Tiles then render their real SVG on the first paint
 * instead of blank / kind fallback / fetch-per-tile.
 *
 * The hash is over the content, so an admin edit (which reloads the live
 * snapshot) gives a new URL and the old one can be cached forever.
 * Server-only.
 */

import { createHash } from "node:crypto";
import type { LiveSnapshot } from "@/graph/live";

export interface PictogramBundle {
  hash: string;
  /** JavaScript source: sets `self.__PICTOS` and fires a `pictos` event. */
  body: string;
}

/** Global name the bundle sets; read by `src/pictograms/overrides.ts`. */
export const PICTOS_GLOBAL = "__PICTOS";
/** Window event fired once the bundle has run. */
export const PICTOS_EVENT = "pictos";

const cache = new WeakMap<LiveSnapshot, PictogramBundle>();

export function pictogramBundle(live: LiveSnapshot): PictogramBundle {
  const hit = cache.get(live);
  if (hit) return hit;
  const items: Record<string, string> = {};
  const names = [...live.snapshot.nodes.values()]
    .filter((n) => n.pictogram)
    .map((n) => n.name)
    .sort();
  for (const name of names) items[name] = live.snapshot.byName.get(name)!.pictogram!;
  const kinds: Record<string, string> = {};
  for (const code of [...live.kindPictograms.keys()].sort()) {
    kinds[code] = live.kindPictograms.get(code)!;
  }
  const json = JSON.stringify({ i: items, k: kinds });
  const hash = createHash("sha256").update(json).digest("hex").slice(0, 16);
  const body =
    `self.${PICTOS_GLOBAL}=${json};` +
    `try{dispatchEvent(new Event(${JSON.stringify(PICTOS_EVENT)}))}catch(e){}`;
  const out = { hash, body };
  cache.set(live, out);
  return out;
}
