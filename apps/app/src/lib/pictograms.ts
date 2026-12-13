/**
 * Item pictograms, read from the API the web already uses as its fallback:
 * GET /api/pictograms/item/<name> and /api/pictograms/kind/<code>
 * (src/contract/misc.ts). Pictograms live in the DB and admins edit them,
 * so the app asks for them rather than bundling a snapshot that would go
 * stale. Answers are cached in memory for the session, requests are
 * deduped, and a tile re-renders when its answer lands.
 *
 * Lookup order matches the web's Pictogram.tsx: the item's own pictogram,
 * else its kind's. (Elements with a symbol never get here: they draw the
 * letter tile.)
 *
 * The markup is parsed by a small allowlist parser mirroring the web's
 * sanitiser (src/pictograms/sanitise.ts): only the shape elements and
 * attributes a pictogram may hold survive, and the style classes
 * (.b .l .k .w in globals.css) become presentation props.
 */
import { useEffect, useSyncExternalStore } from 'react';

import { TileInk } from '@/constants/theme';
import { apiBase } from '@/lib/api';

/** Inner SVG markup, `null` when there is none, `undefined` while unknown. */
type Answer = string | null | undefined;

const items = new Map<string, string | null>();
const kinds = new Map<string, string | null>();
const inFlight = new Map<string, Promise<void>>();
/** Requests that failed (offline, 5xx): treated as "none" until a tile remounts. */
const failed = new Set<string>();
const listeners = new Set<() => void>();

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function load(bucket: 'item' | 'kind', key: string) {
  const id = `${bucket}:${key}`;
  const cache = bucket === 'item' ? items : kinds;
  if (cache.has(key) || inFlight.has(id)) return;
  failed.delete(id);
  const p = fetch(`${apiBase()}/api/pictograms/${bucket}/${encodeURIComponent(key)}`, {
    headers: { accept: 'application/json' },
  })
    .then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { svg } = (await res.json()) as { svg: string | null };
      cache.set(key, svg || null);
    })
    .catch(() => {
      failed.add(id);
    })
    .finally(() => {
      inFlight.delete(id);
      for (const cb of listeners) cb();
    });
  inFlight.set(id, p);
}

function answer(bucket: 'item' | 'kind', key: string): Answer {
  const cache = bucket === 'item' ? items : kinds;
  if (cache.has(key)) return cache.get(key);
  return failed.has(`${bucket}:${key}`) ? null : undefined;
}

function resolve(name: string, kind: string | undefined): Answer {
  const own = answer('item', name);
  if (own) return own;
  // T-0731: while the item's own answer is pending, show nothing rather
  // than its kind's art: a tile drawing some other picture, then swapping
  // it, reads as the wrong tile. The kind's art stands in only once the
  // item is known to have none.
  if (own === undefined) return undefined;
  return kind ? answer('kind', kind) : null;
}

/**
 * Seed item answers the caller already has (e.g. the Collections page sends
 * each item's own pictogram), so a long grid doesn't ask once per tile.
 * `null` means the item has none and its kind's stands in.
 */
export function primeItemPictograms(entries: readonly { name: string; pictogram: string | null }[]) {
  let changed = false;
  for (const { name, pictogram } of entries) {
    if (items.has(name)) continue;
    items.set(name, pictogram || null);
    changed = true;
  }
  if (changed) for (const cb of listeners) cb();
}

/**
 * Start fetching kind pictograms ahead of the tiles that will need them
 * (T-0712: Explore today's picks with no art of their own), so a tile
 * shown later draws at once.
 */
export function preloadKindPictograms(codes: readonly string[]) {
  for (const code of codes) load('kind', code);
}

/** Item pictograms waiting to be fetched by `preloadItemPictograms`. */
const queue: { bucket: 'item' | 'kind'; key: string }[] = [];
/** Fetches a preload keeps open at once, so it never crowds out a tile on screen. */
const PRELOAD_AT_ONCE = 4;
let preloading = 0;

function pump() {
  while (preloading < PRELOAD_AT_ONCE && queue.length > 0) {
    const { bucket, key } = queue.shift()!;
    const cache = bucket === 'item' ? items : kinds;
    const id = `${bucket}:${key}`;
    if (cache.has(key) || inFlight.has(id)) continue;
    load(bucket, key);
    const p = inFlight.get(id);
    if (!p) continue;
    preloading++;
    void p.finally(() => {
      preloading--;
      pump();
    });
  }
}

/**
 * Fetch item pictograms (and their kinds') ahead of the tiles that will
 * show them (T-0731: Combine's catalog grows with the items in play and
 * within reach), a few at a time, so a tile dealt or made later draws at once.
 */
export function preloadItemPictograms(entries: readonly { name: string; kind?: string; symbol?: string | null }[]) {
  for (const e of entries) {
    if (e.symbol != null) continue;
    if (!items.has(e.name)) queue.push({ bucket: 'item', key: e.name });
    if (e.kind && !kinds.has(e.kind)) queue.push({ bucket: 'kind', key: e.kind });
  }
  pump();
}

/**
 * The pictogram markup for an item: a string once found, `null` when it has
 * none (draw the letter tile), `undefined` while loading. Pass `skip` for
 * element tiles, which never show a pictogram.
 */
export function usePictogram(name: string, kind: string | undefined, skip: boolean): Answer {
  const svg = useSyncExternalStore(
    subscribe,
    () => (skip ? null : resolve(name, kind)),
    () => (skip ? null : resolve(name, kind)),
  );
  useEffect(() => {
    if (skip) return;
    load('item', name);
    if (kind) load('kind', kind);
  }, [name, kind, skip]);
  return svg;
}

// ---------------------------------------------------------------------------
// Parsing

export type PictoTag = 'path' | 'circle' | 'ellipse' | 'rect' | 'line' | 'polyline' | 'polygon' | 'g';

export interface PictoNode {
  tag: PictoTag;
  props: Record<string, string | number>;
  children: PictoNode[];
}

const TAGS = new Set<string>(['path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'g']);
const ATTRS = new Set([
  'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'width', 'height', 'd', 'points', 'transform',
]);

/** globals.css `.ic svg .b/.l/.k/.w`, in stylesheet order (later wins). */
const CLASS_PROPS: [string, Record<string, string | number>][] = [
  ['b', { fill: '#fff', stroke: TileInk, strokeWidth: 2.2, strokeLinejoin: 'round', strokeLinecap: 'round' }],
  ['l', { fill: 'none', stroke: TileInk, strokeWidth: 2.2, strokeLinejoin: 'round', strokeLinecap: 'round' }],
  ['k', { fill: TileInk }],
  ['w', { fill: 'none', stroke: '#fff', strokeWidth: 2, strokeLinecap: 'round' }],
];

const parsed = new Map<string, PictoNode[]>();

/** Parse pictogram inner markup into a tree, keeping only allowlisted
 *  elements and attributes. Unknown elements are dropped with their
 *  children. Cached per string. */
export function parsePictogram(svg: string): PictoNode[] {
  const hit = parsed.get(svg);
  if (hit) return hit;
  const root: PictoNode[] = [];
  // Open elements; `null` marks a dropped (unknown) element, whose
  // children are dropped too.
  const stack: (PictoNode | null)[] = [];
  const tagRe = /<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*?)(\/?)\s*>/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(svg)) !== null) {
    const [, closing, rawTag, rest, selfClosing] = m;
    if (closing) {
      stack.pop();
      continue;
    }
    const tag = rawTag.toLowerCase();
    const parent = stack.length ? stack[stack.length - 1] : undefined;
    const keep = TAGS.has(tag) && parent !== null;
    let node: PictoNode | null = null;
    if (keep) {
      node = { tag: tag as PictoTag, props: attrsToProps(rest), children: [] };
      (parent ? parent.children : root).push(node);
    }
    if (!selfClosing) stack.push(node);
  }
  parsed.set(svg, root);
  return root;
}

function attrsToProps(rest: string): Record<string, string | number> {
  const props: Record<string, string | number> = {};
  const classes: string[] = [];
  const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let a: RegExpExecArray | null;
  while ((a = attrRe.exec(rest)) !== null) {
    const name = a[1].toLowerCase();
    const value = a[3] ?? a[4] ?? '';
    if (name === 'class') classes.push(...value.split(/\s+/));
    else if (ATTRS.has(name) && !/url\s*\(|data:|javascript:/i.test(value)) props[name] = value;
  }
  for (const [cls, style] of CLASS_PROPS) if (classes.includes(cls)) Object.assign(props, style);
  return props;
}
