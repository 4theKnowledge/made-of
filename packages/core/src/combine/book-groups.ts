/**
 * The collection book's sub-kind sections (T-0813): one kind's items split
 * by sub-kind, so "Object" reads as Clothing, Toy, Vehicle and so on, each
 * with its own count. Pure; the app's book and the account Collections
 * screen both use it.
 */

export interface SubkindGroup {
  /** The sub-kind code, or null for the kind's items without one. */
  subkind: string | null;
  /** The sub-kind's label, or null when `subkind` is. */
  label: string | null;
  ids: string[];
}

export interface SubkindItem {
  subkind?: string | null;
  subkindLabel?: string | null;
}

/**
 * `ids` (one kind's items, in the book's order) split by sub-kind. Sections
 * come in label order, each keeping the order its items had; items with no
 * sub-kind come last in one unlabelled section. When no item has a
 * sub-kind the result is that one section, so a caller draws the kind as
 * before.
 */
export function groupBySubkind(ids: readonly string[], items: Readonly<Record<string, SubkindItem | undefined>>): SubkindGroup[] {
  const groups = new Map<string, SubkindGroup>();
  const rest: string[] = [];
  for (const id of ids) {
    const it = items[id];
    const code = it?.subkind ?? null;
    if (!code) {
      rest.push(id);
      continue;
    }
    let g = groups.get(code);
    if (!g) {
      g = { subkind: code, label: it?.subkindLabel || code, ids: [] };
      groups.set(code, g);
    }
    g.ids.push(id);
  }
  const out = [...groups.values()].sort((a, b) => (a.label ?? '').localeCompare(b.label ?? ''));
  if (rest.length) out.push({ subkind: null, label: null, ids: rest });
  return out;
}

/** An item's kind as the book names it: its sub-kind's label, else the kind, capitalised. */
export function kindName(item: { kind: string; subkindLabel?: string | null }): string {
  if (item.subkindLabel) return item.subkindLabel;
  return item.kind ? item.kind.charAt(0).toUpperCase() + item.kind.slice(1) : item.kind;
}
