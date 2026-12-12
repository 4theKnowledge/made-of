/**
 * Labels the web's item and Explore pages use, copied from
 * packages/core/src/rel.ts, packages/core/src/taxonomy.ts and src/lib/year.ts.
 * The app isn't linked to `@made-of/core` yet (adding it means a Metro config
 * change, which needs every running Metro restarted), so keep these in step
 * by hand until it is.
 */
import type { LinkType } from '@/lib/api';

export type Confidence = 'established' | 'strong' | 'debated' | 'hypothesis';

/** Per link type: the up and down labels, the group heading and its one-line description. */
export const REL: Record<LinkType, { up: string; down: string; group: string; desc: string; dash: string }> = {
  f: { up: 'Made from', down: 'Goes into', group: 'Made from', desc: 'An ingredient that becomes part of the thing.', dash: '' },
  w: {
    up: 'Made with',
    down: 'Used to make',
    group: 'Made with',
    desc: "A tool or process that's needed but doesn't end up in the thing.",
    dash: '6 5',
  },
  n: {
    up: 'Depends on',
    down: 'Makes possible',
    group: 'Depends on',
    desc: "Something it couldn't exist without, like energy, food or the right conditions, that isn't an ingredient.",
    dash: '1.5 4.5',
  },
  s: {
    up: 'Comes from',
    down: 'Source of',
    group: 'Comes from',
    desc: "Where something is found or produced, when that's worth knowing.",
    dash: '14 4 2 4',
  },
  e: { up: 'Evolved from', down: 'Evolved into', group: 'Evolved from', desc: 'A living ancestor. Used only for living things.', dash: '3 3 9 3' },
};

/** Group order on both sides of the bowtie (the web's RORDER). */
export const RORDER: LinkType[] = ['e', 'f', 'w', 'n', 's'];

/** Labels for the seeded kinds; an admin-added kind falls back to its code, capitalised. */
const KIND: Record<string, string> = {
  cosmic: 'Cosmic',
  element: 'Element',
  mineral: 'Mineral',
  living: 'Living',
  substance: 'Substance',
  food: 'Food',
  energy: 'Energy',
  part: 'Part',
  object: 'Object',
  tool: 'Tool',
  place: 'Place',
  information: 'Information',
};

export const kindLabel = (code: string) => KIND[code] ?? code.charAt(0).toUpperCase() + code.slice(1);

/** The evidence drawer's confidence copy; `tone` picks the palette colour (the web's CSS var). */
export const CONFIDENCE: Record<Confidence, { label: string; desc: string; tone: 'good' | 'strong' | 'warn' | 'bad' }> = {
  established: { label: 'Established', desc: 'Textbook consensus. Very unlikely to change.', tone: 'good' },
  strong: { label: 'Strong', desc: 'Well supported, though details are still argued.', tone: 'strong' },
  debated: { label: 'Debated', desc: 'Serious competing explanations exist.', tone: 'warn' },
  hypothesis: { label: 'Hypothesis', desc: 'Plausible, but the evidence is thin.', tone: 'bad' },
};

const fmtN = (v: number) => String(+v.toFixed(1));

/** `first_appeared` for display, against the current year (src/lib/year.ts). */
export function formatFirstAppeared(raw: string | null): { label: string; short: string } | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '?') return null;
  const now = new Date().getUTCFullYear();
  let circa = false;
  let y = trimmed;
  if (y[0] === '~') {
    circa = true;
    y = y.slice(1);
  }
  let label: string;
  let short: string;
  if (/bya$/.test(y)) {
    const v = parseFloat(y);
    label = `${fmtN(v)} billion years ago`;
    short = `${fmtN(v)} bn yrs ago`;
  } else if (/mya$/.test(y)) {
    const v = parseFloat(y);
    label = `${fmtN(v)} million years ago`;
    short = `${fmtN(v)} m yrs ago`;
  } else if (/ka$/.test(y)) {
    const v = parseFloat(y);
    label = `${(v * 1000).toLocaleString('en')} years ago`;
    short = `${(v * 1000).toLocaleString('en')} yrs ago`;
  } else {
    const v = parseInt(y, 10);
    if (Number.isNaN(v)) return null;
    const yearsAgo = Math.max(now - v, 0);
    if (v < 0) label = `${(-v).toLocaleString('en')} BCE`;
    else if (v < 1000) label = `${v} CE`;
    else label = String(v);
    short = label;
    if (v >= 1 && v <= now) {
      label = yearsAgo === 0 ? label : `${label} (${yearsAgo} yr${yearsAgo === 1 ? '' : 's'} ago)`;
    }
  }
  if (circa) {
    label = (/ago$/.test(label) ? 'About ' : 'c. ') + label;
    short = 'c. ' + short;
  }
  return { label, short };
}
