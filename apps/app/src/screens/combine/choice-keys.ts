/**
 * A picker option's identity (T-0664), so a pick and the cards' order
 * survive the server's answer. With device prediction the picker opens from
 * the phone's guess, whose undiscovered options aren't in the server's
 * (shuffled) order yet; a pick is sent as a position in that order.
 *
 * The key is the output ("?" when hidden) and the ingredients, plus its
 * occurrence among equal keys: hidden outputs look alike, so the n-th "?"
 * on the phone is the n-th "?" on the server as far as the player can tell.
 */
export interface ChoiceOption {
  out: string | null;
  all: readonly string[];
}

export function optionKeys(options: readonly ChoiceOption[]): string[] {
  const seen = new Map<string, number>();
  return options.map((o) => {
    const base = `${o.out ?? '?'}|${o.all.join('+')}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return `${base}#${n}`;
  });
}

/**
 * The order a picker shows its options in (T-0680), as keys: hidden
 * outputs ("?") first in a random order, then the known ones A–Z by name
 * (ties by their ingredients). The shuffle is display only: the server
 * still deals, and a pick is sent by its live index through the keys.
 */
export function displayOrder(options: readonly ChoiceOption[], nameOf: (id: string) => string | undefined): string[] {
  const keys = optionKeys(options);
  const hidden: string[] = [];
  const known: { k: string; name: string; all: string }[] = [];
  options.forEach((o, i) => {
    if (o.out == null) hidden.push(keys[i]);
    else known.push({ k: keys[i], name: (nameOf(o.out) ?? o.out).toLowerCase(), all: o.all.map((x) => nameOf(x) ?? x).join('+') });
  });
  for (let i = hidden.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [hidden[i], hidden[j]] = [hidden[j], hidden[i]];
  }
  known.sort((a, b) => a.name.localeCompare(b.name) || a.all.localeCompare(b.all));
  return [...hidden, ...known.map((x) => x.k)];
}

/** A picker's identity while it stays open: its kind and cells. */
export const pickerId = (c: { kind: string; cells: readonly number[] }) => `${c.kind}:${c.cells.join(',')}`;
