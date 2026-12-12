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

/** A picker's identity while it stays open: its kind and cells. */
export const pickerId = (c: { kind: string; cells: readonly number[] }) => `${c.kind}:${c.cells.join(',')}`;
