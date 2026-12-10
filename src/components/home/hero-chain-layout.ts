import type { ItemKind, Tier } from "@/db/schema";

/**
 * The home hero chain's data and layout (T-0545), kept out of the client
 * component so it can be unit-tested.
 */

export interface TreeItem {
  slug: string;
  name: string;
  tier: Tier;
  kind: ItemKind;
  symbol: string | null;
  pictogram: string | null;
}

/**
 * One stage of the chain: its inputs make its outputs. Most stages converge
 * several inputs into one output; the big bang fans out, one input into
 * several outputs (the first atoms).
 */
export interface ChainStage {
  id: string;
  era?: string;
  inputs: TreeItem[];
  outputs: TreeItem[];
}

export type Column = {
  id: string;
  items: Array<{
    key: string;
    item: TreeItem;
    isFinal: boolean;
    isFinale: boolean;
    /**
     * Dims once this column is revealed: the item sat out the next stage
     * (lithium, after the big bang, makes no star).
     */
    fadeAt?: number;
  }>;
  isFinal: boolean;
  isFinale: boolean;
};

export type Edge = {
  fromCol: number;
  fromSlot: number;
  toCol: number;
  toSlot: number;
};

export type Flat = {
  columns: Column[];
  edges: Edge[];
  eras: Record<number, string | undefined>;
};

/**
 * Lay the stages out as columns joined by edges. A stage whose first input
 * is already in the previous stage's output column reuses that column
 * (adding any inputs it lacks); only items that are the stage's inputs get
 * beams, and the rest fade once the stage's outputs show.
 */
export function flatten(stages: ChainStage[]): Flat {
  const columns: Column[] = [];
  const edges: Edge[] = [];
  const eras: Record<number, string | undefined> = {};

  stages.forEach((stage, si) => {
    const isFinaleStage = si === stages.length - 1;
    const prevFinalCol = columns.length - 1;
    const prevFinalColumn = prevFinalCol >= 0 ? columns[prevFinalCol] : null;
    const firstInput = stage.inputs[0]?.slug;
    const reuses =
      !!prevFinalColumn?.isFinal &&
      firstInput !== undefined &&
      prevFinalColumn.items.some((it) => it.item.slug === firstInput);

    let inputsCol: number;

    if (reuses && prevFinalColumn) {
      stage.inputs.forEach((it, i) => {
        if (prevFinalColumn.items.some((c) => c.item.slug === it.slug)) return;
        prevFinalColumn.items.push({
          key: `${stage.id}-sib-${i}`,
          item: it,
          isFinal: false,
          isFinale: false,
        });
      });
      inputsCol = prevFinalCol;
    } else {
      columns.push({
        id: `${stage.id}-in`,
        items: stage.inputs.map((it, i) => ({
          key: `${stage.id}-in-${i}`,
          item: it,
          isFinal: false,
          isFinale: false,
        })),
        isFinal: false,
        isFinale: false,
      });
      inputsCol = columns.length - 1;

      // Editorial fan-out: previous final → every input of this stage.
      if (si > 0 && prevFinalColumn && prevFinalColumn.isFinal) {
        stage.inputs.forEach((_, slot) => {
          edges.push({
            fromCol: prevFinalCol,
            fromSlot: 0,
            toCol: inputsCol,
            toSlot: slot,
          });
        });
      }
    }

    columns.push({
      id: `${stage.id}-final`,
      items: stage.outputs.map((it, i) => ({
        key: `${stage.id}-final-${i}`,
        item: it,
        isFinal: true,
        isFinale: isFinaleStage,
      })),
      isFinal: true,
      isFinale: isFinaleStage,
    });
    const finalCol = columns.length - 1;

    const inputSlugs = new Set(stage.inputs.map((it) => it.slug));
    columns[inputsCol].items.forEach((it, slot) => {
      if (!inputSlugs.has(it.item.slug)) {
        it.fadeAt = finalCol;
        return;
      }
      stage.outputs.forEach((_, out) => {
        edges.push({
          fromCol: inputsCol,
          fromSlot: slot,
          toCol: finalCol,
          toSlot: out,
        });
      });
    });

    // A stage's era labels its output column. A fan-out stage labels its
    // source instead: it shows from the first frame, and it keeps clear of
    // the next stage's era, whose output column sits right beside the
    // fan-out's outputs.
    const fansOut = stage.outputs.length > 1 && eras[inputsCol] === undefined;
    eras[fansOut ? inputsCol : finalCol] = stage.era;
  });

  return { columns, edges, eras };
}
