import React from "react";
import { Pictogram } from "@/pictograms/Pictogram";
import type { GameState } from "@/combine/engine";
import type { ThemeBundle } from "@/combine/types";
import { cap } from "@made-of/core/taxonomy";
import type { Fx, Preview } from "@/components/combine/board-parts/types";
import { fillVar } from "@/components/combine/board-parts/util";
import { ChainOverlay } from "@/components/combine/board-parts/board/ChainOverlay";

export function Board({
  state,
  bundle,
  fx,
  preview,
  dragOver,
  clearMode,
  moveMode,
  shoreMode,
  pluckMode,
  lastChance,
  highlightCells,
  onCellTap,
  onCellPointerDown,
}: {
  state: GameState;
  bundle: ThemeBundle;
  fx: Fx;
  preview: Map<number, Preview>;
  dragOver: { cell: number | null; ok: boolean } | null;
  clearMode: boolean;
  moveMode: { from: number | null } | null;
  shoreMode: boolean;
  pluckMode: boolean;
  lastChance: boolean;
  /** Cells to highlight as the ingredients of a user-tapped reachable
   *  recipe (right-side column). Non-highlighted cells get a dim class so
   *  the eye snaps to the relevant tiles. Null = no highlight active. */
  highlightCells: ReadonlySet<number> | null;
  onCellTap: (cell: number) => void;
  onCellPointerDown: (cell: number, e: React.PointerEvent<HTMLButtonElement>) => void;
}) {
  const size = state.n;
  const hasHighlight = highlightCells != null && highlightCells.size > 0;
  return (
    <div
      className={
        "cbboard" +
        (lastChance ? " cbboard-lastchance" : "") +
        (hasHighlight ? " cbboard-hl" : "")
      }
      style={{ "--cbn": size } as React.CSSProperties}
      role="grid"
      aria-label="Board"
      data-tour="board"
    >
      {state.board.map((v, i) => {
        // Warning countdown is engine-authoritative via `crumb.warn`: it's
        // set once the tile enters the last ~3 ticks of its TTL and then
        // decrements by 1 per move, so a sudden occupancy jump can't skip
        // the visible warning.
        const warn =
          v && state.crumb[i]?.id === v ? state.crumb[i]!.warn : undefined;
        const turnsLeft = warn ?? 0;
        const over =
          dragOver && dragOver.cell === i
            ? dragOver.ok
              ? "ok"
              : "no"
            : null;
        const isClearable = clearMode && v != null;
        const isMovable =
          moveMode != null && moveMode.from == null && v != null;
        const isMoving = moveMode != null && moveMode.from === i;
        const isShored = state.shored[i] === true;
        const isShoreable = shoreMode && turnsLeft > 0 && !isShored;
        // Pluck targets any tile on the board — cosmetically reuse the
        // "clearable" affordance since both modes want "any full tile is
        // tappable". The onCellTap handler enforces capacity.
        const isPluckable = pluckMode && v != null;
        const isHighlighted = hasHighlight && highlightCells!.has(i);
        return (
          <Cell
            key={i}
            cell={i}
            id={v}
            bundle={bundle}
            crumbleTurnsLeft={turnsLeft}
            fx={fx}
            preview={preview.get(i)}
            over={over}
            clearable={isClearable || isPluckable}
            movable={isMovable}
            moving={isMoving}
            shoreable={isShoreable}
            shored={isShored}
            highlighted={isHighlighted}
            onTap={() => onCellTap(i)}
            onPointerDown={(e) => onCellPointerDown(i, e)}
          />
        );
      })}
      {fx.trace && <ChainOverlay trace={fx.trace} />}
    </div>
  );
}


function Cell({
  cell,
  id,
  bundle,
  crumbleTurnsLeft,
  fx,
  preview,
  over,
  clearable,
  movable,
  moving,
  shoreable,
  shored,
  highlighted,
  onTap,
  onPointerDown,
}: {
  cell: number;
  id: string | null;
  bundle: ThemeBundle;
  crumbleTurnsLeft: number;
  fx: Fx;
  preview: Preview | undefined;
  over: "ok" | "no" | null;
  clearable: boolean;
  movable: boolean;
  moving: boolean;
  shoreable: boolean;
  shored: boolean;
  highlighted: boolean;
  onTap: () => void;
  onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => void;
}) {
  // Visual-only overlays: the engine has already mutated state (consumed
  // ingredients, placed/removed outputs) by the time the UI applies fx, so
  // for the animation window we may need to render a tile the engine no
  // longer has. In priority order: fuseGhost (ingredient during pulse) →
  // popGhost (output that will ship this frame) → shipped (output flying
  // off) → actual state tile.
  const fuseGhostId = fx.fuseGhosts?.get(cell);
  const isPop = fx.pop === cell;
  const popGhostId = isPop ? fx.popGhost : undefined;
  const isShipped = fx.shipped?.at === cell;
  const shipGhostId = isShipped ? fx.shipped?.out : undefined;
  const rawDisplayId = fuseGhostId || popGhostId || id || shipGhostId || null;
  // A stored id with no bundle match (stale save after content reseed —
  // see T-0362) would otherwise render a .full cell with no pictogram or
  // name. Treat as empty so the board doesn't lie about what's placed.
  const item = rawDisplayId ? bundle.items.get(rawDisplayId) ?? null : null;
  const displayId = item ? rawDisplayId : null;
  const empty = !displayId;
  const ghostItem = preview?.out ? bundle.items.get(preview.out) : null;

  const inFuse = fx.fuse?.has(cell) ?? false;
  const inCrumble = fx.crumble?.has(cell) ?? false;
  // Promote-badge: how many 1-input recipes use this live tile as their
  // sole ingredient. Only counted on the actual board tile (not fx
  // ghosts) and only when nothing else is happening on the cell.
  const promoteCount =
    id && !fuseGhostId && !popGhostId && !isShipped
      ? (bundle.byIngredient.get(id) ?? []).reduce(
          (n, r) => (r.all.length === 1 && r.all[0] === id ? n + 1 : n),
          0,
        )
      : 0;
  const isPlaced = fx.placed === cell;
  const isNope = fx.nope === cell;
  const burst = fx.burst?.at === cell ? fx.burst : null;
  const isDiscover = fx.discover === cell;
  const inChain =
    !!fx.trace && !fx.trace.solo && fx.trace.members.has(cell);

  const classes = ["cbc"];
  if (!empty) classes.push("full");
  if (isPlaced) classes.push("placed");
  if (inFuse) classes.push("fuse");
  if (isPop) classes.push("cbpopc");
  if (isDiscover) classes.push("cbdiscovered");
  if (inChain) classes.push("cbchainm");
  if (isNope) classes.push("nope");
  if (isShipped) classes.push("ship");
  if (crumbleTurnsLeft > 0 && !inCrumble) classes.push("crumbling");
  if (inCrumble) classes.push("crumble");
  // Preview classes: empty cells where the selected tile would combine → .can;
  // occupied cells where drop-on-top would combine → .over (via .full.over).
  if (empty && preview) classes.push("can");
  if (!empty && preview?.on) classes.push("over");
  // Drag-ghost over highlighting takes precedence over preview.
  if (over === "ok") classes.push("over");
  if (over === "no") classes.push("overno");
  // Helper modes.
  if (clearable) classes.push("clearable");
  if (movable) classes.push("movable");
  if (moving) classes.push("moving");
  if (shoreable) classes.push("shoreable");
  if (shored) classes.push("shored");
  if (highlighted) classes.push("hl");

  const words = displayId ? displayId.split("-") : [];
  const longest = Math.max(0, ...words.map((w) => w.length));
  const lenClass = longest >= 10 ? " l2" : longest >= 7 ? " l1" : "";

  const ariaLabel = item
    ? `${cap(item.name)}${moving ? ", selected to move" : ""}${
        promoteCount > 0 && !moving
          ? promoteCount > 1
            ? `, tap to make one of ${promoteCount} things`
            : ", tap to transform"
          : ""
      }${
        shored
          ? ", shored: won't crumble"
          : crumbleTurnsLeft > 0
          ? `, crumbling: nothing in this age uses it, gone in ${crumbleTurnsLeft} turns`
          : ""
      }`
    : preview?.out
      ? `Empty. Placing here makes ${cap(preview.out)}`
      : `Empty cell ${cell}`;

  return (
    <button
      type="button"
      className={classes.join(" ")}
      data-cb={cell}
      data-testid={`combine-cell-${cell}`}
      style={{
        ...(item ? fillVar(item) : {}),
        ...(inChain && fx.trace
          ? ({ "--chain-tier": `var(--f${fx.trace.tier})` } as React.CSSProperties)
          : {}),
      }}
      onClick={onTap}
      onPointerDown={onPointerDown}
      aria-label={ariaLabel}
      {...(moving ? { "aria-pressed": true } : {})}
    >
      {item && (
        <>
          <Pictogram
            name={item.name}
            tier={item.tier}
            kind={item.kind}
            symbol={item.symbol}
          />
          <span className={`cbn${lenClass}`}>{cap(item.name)}</span>
        </>
      )}
      {empty && ghostItem && (
        <>
          <span className="ghost2">
            <Pictogram
              name={ghostItem.name}
              tier={ghostItem.tier}
              kind={ghostItem.kind}
              symbol={ghostItem.symbol}
            />
          </span>
          {preview && preview.n && preview.n > 1 && (
            <span className="alts" aria-hidden="true">
              +{preview.n - 1}
            </span>
          )}
        </>
      )}
      {burst && <span className="pts">+{burst.pts}</span>}
      {isDiscover && <span className="cbspark" aria-hidden="true" />}
      {isNope && <span className="pts nope">no recipe</span>}
      {isShipped && (
        <span className="pts ship">shipped +{fx.shipped!.bonus}</span>
      )}
      {promoteCount > 0 && (
        <span className="pmk" aria-hidden="true">
          <svg viewBox="0 0 10 10">
            <path d="M5 8.5 L5 2 M2 4.5 L5 2 L8 4.5" />
          </svg>
          {promoteCount > 1 && <b>{promoteCount}</b>}
        </span>
      )}
      {crumbleTurnsLeft > 0 && !inCrumble && (
        <span className="crk" aria-hidden="true">
          {crumbleTurnsLeft}
        </span>
      )}
    </button>
  );
}
