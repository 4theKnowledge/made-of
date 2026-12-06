import { getLiveSnapshot } from "@/graph/live";
import { pictogramBundle } from "./bundle";

/** <head> tag for the client pictogram bundle (T-0396). Synchronous on
 *  purpose: it must run before hydration so tiles paint their real SVG on
 *  the first render. It's ~20 KB gzipped and immutable-cached by content
 *  hash, so only a first visit (or an admin edit) pays for it.
 *
 *  At build time (no DB) and if the snapshot can't load, it points at the
 *  short-cached `current.js` instead of a hash. */
export async function PictogramScript() {
  let file = "current";
  if (process.env.NEXT_PHASE !== "phase-production-build") {
    try {
      file = pictogramBundle(await getLiveSnapshot()).hash;
    } catch {
      // Fall back to current.js; the client's per-name fetch covers the rest.
    }
  }
  // eslint-disable-next-line @next/next/no-sync-scripts
  return <script src={`/pictograms/${file}.js`} />;
}
