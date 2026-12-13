/**
 * History's Level sort (T-0580): items grouped under the level they were
 * first had at, highest level first (where the run is now, like the
 * missions log's newest first, T-0676), A–Z within each. Items with no recorded
 * level (had before the run recorded levels) go under a final "Earlier"
 * group. Shared by the web and the app so the two can't drift.
 */
export interface HistoryGroup<T> {
  /** "Level 3", or "Earlier" for items with no recorded level. */
  label: string;
  items: T[];
}

export function groupHistoryByLevel<T extends { id: string; name: string }>(
  items: readonly T[],
  levels: Readonly<Record<string, number>> | undefined,
): HistoryGroup<T>[] {
  const by = new Map<number, T[]>();
  const earlier: T[] = [];
  for (const it of items) {
    const lv = levels?.[it.id];
    if (typeof lv === "number" && lv > 0) {
      const list = by.get(lv);
      if (list) list.push(it);
      else by.set(lv, [it]);
    } else earlier.push(it);
  }
  const az = (a: T, b: T) => a.name.localeCompare(b.name);
  const groups: HistoryGroup<T>[] = [...by.keys()]
    .sort((a, b) => b - a)
    .map((lv) => ({ label: `Level ${lv}`, items: by.get(lv)!.sort(az) }));
  if (earlier.length) groups.push({ label: "Earlier", items: earlier.sort(az) });
  return groups;
}

/**
 * History's A–Z sort (T-0692): items under their first letter, A to Z,
 * A–Z within each. Anything not starting with a letter goes under "#",
 * first.
 */
export function groupHistoryByLetter<T extends { name: string }>(items: readonly T[]): HistoryGroup<T>[] {
  const by = new Map<string, T[]>();
  for (const it of [...items].sort((a, b) => a.name.localeCompare(b.name))) {
    const ch = it.name.trim().charAt(0).toUpperCase();
    const key = /^[A-Z]$/.test(ch) ? ch : "#";
    const list = by.get(key);
    if (list) list.push(it);
    else by.set(key, [it]);
  }
  return [...by.keys()]
    .sort((a, b) => (a === "#" ? -1 : b === "#" ? 1 : a.localeCompare(b)))
    .map((label) => ({ label, items: by.get(label)! }));
}
