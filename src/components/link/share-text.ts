import { cap } from "@/lib/taxonomy";

/** What the Daily link share text needs (T-0484: pulled out of LinkBoard
 *  so /admin/share can preview it). */
export interface LinkShareInput {
  number: number;
  start: string;
  goal: string;
  moves: number;
  par: number;
  deltas: ReadonlyArray<"closer" | "same" | "further" | string>;
  hints: number;
  /** Site origin, e.g. "https://madeof.app". Empty to leave the URL off. */
  origin: string;
}

/** The text the Daily link "Copy" button puts on the clipboard. */
export function linkShareText(p: LinkShareInput): string {
  const squaresPlain = p.deltas
    .map((d) => (d === "closer" ? "▲" : d === "same" ? "●" : "▼"))
    .join("");
  const hintSuffix = p.hints ? ` · ${p.hints} hint${p.hints > 1 ? "s" : ""}` : "";
  return [
    `Made Of · Daily link #${p.number}`,
    `${cap(p.start)} → ${cap(p.goal)}`,
    `${p.moves} moves (par ${p.par})`,
    squaresPlain + hintSuffix,
    p.origin ? `${p.origin}/` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
