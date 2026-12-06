"use client";

/**
 * The `.ic` tile from the prototype. See globals.css `.ic` and friends.
 *
 * Lookup order (highest priority first):
 *   - Caller supplies `pictogram` prop (from the DB)             → use it.
 *   - Element with a `symbol`                                    → letter tile.
 *   - `itemOverrides` map                                        → use it.
 *   - `kindOverrides` map                                        → use it.
 *
 * Server-side the maps are hydrated from the live snapshot at boot. In the
 * browser they're seeded from the pictogram bundle script the root layout
 * loads in <head> before hydration (T-0396), so the first client render
 * matches the server HTML and client-only tiles paint immediately. Only if
 * that bundle never loaded does a tile fall back to fetching
 * /api/pictograms/item/<name> and /api/pictograms/kind/<kind> (deduped,
 * with "has none" answers remembered).
 *
 * The tile's fill colour is tier-pastel (`--fF`..`--fS`) exactly as the
 * prototype does. We never use colour tokens inline; the parent sets a
 * `--fill` CSS variable so dark mode and the Focus card's inverted palette
 * continue to work unchanged.
 */

import { useEffect, useSyncExternalStore } from "react";
import type { ItemKind, Tier } from "@/db/schema";
import { bundleLoaded, itemOverrides, kindOverrides, seedFromBundle } from "./overrides";

// Dedupe in-flight fetches so N concurrent renders of the same name
// trigger exactly one network request.
const itemInFlight = new Map<string, Promise<string | null>>();
const kindInFlight = new Map<string, Promise<string | null>>();
// Names/kinds the server said have no pictogram, so we don't ask again.
const itemMissing = new Set<string>();
const kindMissing = new Set<string>();

// Simple pub-sub: when a fetch resolves, re-render every mounted Pictogram
// that was waiting on it. Keyed by item name or kind code.
type Subscriber = () => void;
const itemSubs = new Map<string, Set<Subscriber>>();
const kindSubs = new Map<string, Set<Subscriber>>();

function subscribe(
  bucket: Map<string, Set<Subscriber>>,
  key: string,
  cb: Subscriber,
) {
  let set = bucket.get(key);
  if (!set) {
    set = new Set();
    bucket.set(key, set);
  }
  set.add(cb);
  return () => {
    set!.delete(cb);
    if (set!.size === 0) bucket.delete(key);
  };
}

function notify(bucket: Map<string, Set<Subscriber>>, key: string) {
  const set = bucket.get(key);
  if (!set) return;
  for (const cb of set) cb();
}

// If a tile rendered before the bundle script ran, re-render everything
// once it does.
if (typeof window !== "undefined") {
  window.addEventListener("pictos", () => {
    seedFromBundle();
    for (const bucket of [itemSubs, kindSubs]) {
      for (const set of bucket.values()) for (const cb of set) cb();
    }
  });
}

function itemSvgFor(name: string): string | undefined {
  seedFromBundle();
  return itemOverrides.get(name);
}

function kindSvgFor(code: string): string | undefined {
  seedFromBundle();
  return kindOverrides.get(code);
}

async function fetchItemPictogram(name: string): Promise<string | null> {
  let p = itemInFlight.get(name);
  if (p) return p;
  p = fetch(`/api/pictograms/item/${encodeURIComponent(name)}`, {
    credentials: "same-origin",
  })
    .then((r) => (r.ok ? (r.json() as Promise<{ svg: string | null }>) : null))
    .then((j) => {
      const svg = j?.svg ?? null;
      if (svg) itemOverrides.set(name, svg);
      else if (j) itemMissing.add(name);
      notify(itemSubs, name);
      return svg;
    })
    .catch(() => null)
    .finally(() => {
      itemInFlight.delete(name);
    });
  itemInFlight.set(name, p);
  return p;
}

async function fetchKindPictogram(code: string): Promise<string | null> {
  let p = kindInFlight.get(code);
  if (p) return p;
  p = fetch(`/api/pictograms/kind/${encodeURIComponent(code)}`, {
    credentials: "same-origin",
  })
    .then((r) => (r.ok ? (r.json() as Promise<{ svg: string | null }>) : null))
    .then((j) => {
      const svg = j?.svg ?? null;
      if (svg) kindOverrides.set(code, svg);
      else if (j) kindMissing.add(code);
      notify(kindSubs, code);
      return svg;
    })
    .catch(() => null)
    .finally(() => {
      kindInFlight.delete(code);
    });
  kindInFlight.set(code, p);
  return p;
}

const TIER_FILL: Record<Tier, string> = {
  F: "var(--fF)",
  N: "var(--fN)",
  M: "var(--fM)",
  C: "var(--fC)",
  P: "var(--fP)",
  S: "var(--fS)",
};

export interface PictogramProps {
  /** The item's lowercase name (as in DATA), used to look up a specific picto. */
  name: string;
  tier: Tier;
  kind: ItemKind;
  /** Element symbol like "H", "Fe". If present, we render the letter tile. */
  symbol?: string | null;
  /** DB-sourced SVG inner-markup. When supplied, takes precedence over
   *  every other lookup. Server components with access to the graph node
   *  (which carries `pictogram`) should pass this through. */
  pictogram?: string | null;
  /** Optional pixel size override; defaults to CSS. */
  size?: number;
  /** Extra class names (prototype adds `sm` or similar). */
  className?: string;
}

export function Pictogram({
  name,
  tier,
  kind,
  symbol,
  pictogram,
  size,
  className,
}: PictogramProps) {
  const style = {
    "--fill": TIER_FILL[tier],
    ...(size ? { width: size, height: size } : {}),
  } as React.CSSProperties;

  // Read from the override maps on every render so a reused component
  // instance (e.g. a Combine tile that swaps from "wood" to "carbon
  // dioxide") always renders the correct item. useSyncExternalStore
  // re-renders when the map changes for THIS name/kind.
  const itemSvg = useSyncExternalStore(
    (cb) => subscribe(itemSubs, name, cb),
    () => itemSvgFor(name),
    () => itemSvgFor(name),
  );
  const kindSvg = useSyncExternalStore(
    (cb) => subscribe(kindSubs, kind, cb),
    () => kindSvgFor(kind),
    () => kindSvgFor(kind),
  );

  useEffect(() => {
    // Nothing to fetch for letter tiles, explicit SVGs, or once the full
    // bundle is loaded (a missing entry then means "has none").
    if (symbol || pictogram || bundleLoaded()) return;
    const hasItem = itemOverrides.has(name);
    if (!hasItem && !itemMissing.has(name)) void fetchItemPictogram(name);
    if (!hasItem && !kindOverrides.has(kind) && !kindMissing.has(kind)) {
      void fetchKindPictogram(kind);
    }
  }, [name, kind, symbol, pictogram]);

  if (symbol) {
    return (
      <span className={`ic el${className ? ` ${className}` : ""}`} style={style}>
        <b>{symbol}</b>
      </span>
    );
  }

  const svg = pictogram ?? itemSvg ?? kindSvg ?? "";

  return (
    <span className={`ic${className ? ` ${className}` : ""}`} style={style}>
      <svg
        viewBox="0 0 32 32"
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    </span>
  );
}
