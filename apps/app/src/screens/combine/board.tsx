import { memo, useEffect, useMemo, useState } from 'react';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  measure,
  useAnimatedProps,
  withDelay,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  useDerivedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import Svg, { Circle, Path } from 'react-native-svg';

import { Glow } from '@/components/glow';
import { haptic } from '@/lib/haptics';
import { Text } from '@/components/text';
import { Fonts, TierFill, TileInk, type Palette } from '@/constants/theme';

import type { CatalogItem, CombineView, Preview } from './api';
import { BOARD_BORDER, BOARD_GAP, BOARD_PAD, cellAt, cellSize, type DragShared } from './drag';
import { DragName } from './drag-name';
import { cap } from './format';
import { boardEdges, boardJoins, lookFx, lookPalette, neighbourMask, SIDE_E, SIDE_N, SIDE_S, SIDE_W, tierStyle, useTileLook, type TileLook } from './look';
import { TileFace } from './tile';
import type { CellFx, Fx, HelperMode, Trace } from './use-combine-run';
import { CHALLENGE_PACE } from './hud';

/**
 * The grid (the web's `.cbboard`). Each cell is a tap target (tap to place
 * the selected tile, to promote, or to use a helper) and a drop target for
 * drags, which hit-test against the board's measured frame on the UI
 * thread (./drag.ts). Effects come from the server's events: a placed tile
 * settles, ingredients shrink into the made tile, which pops with its
 * points; a refused drop shakes. Reduced motion keeps the state changes
 * and drops the movement.
 */
export function Board({
  view,
  items,
  fx,
  preview,
  pendingCell,
  promote,
  promoteN,
  helperMode,
  moveFrom,
  hintCells,
  tutCells = null,
  drag,
  boardRef,
  size,
  colors,
  reduceMotion,
  onCellTap,
  onMoveDrop,
  onOk,
  onGrab,
  onCellInfo,
}: {
  view: CombineView;
  items: ReadonlyMap<string, CatalogItem>;
  fx: Fx;
  /** Drop previews for the picked-up or selected tile. */
  preview: Record<string, Preview> | null;
  pendingCell: number | null;
  promote: readonly number[];
  /** Cell → promote outputs when more than one: the badge's number. */
  promoteN?: Record<string, number>;
  helperMode: HelperMode | null;
  moveFrom: number | null;
  hintCells: readonly number[] | null;
  /** The tutorial step's outlined cells: the rest dim (the web's .cbboard-hl). */
  tutCells?: readonly number[] | null;
  drag: DragShared;
  boardRef: DragShared['boardRef'];
  size: number;
  colors: Palette;
  reduceMotion: boolean;
  onCellTap: (cell: number) => void;
  /** Move helper: a tile dragged from one cell to another. */
  onMoveDrop?: (from: number, to: number) => void;
  /** Where each tile would combine on a drop (`board:3` for Move, T-0665). */
  onOk?: Record<string, number[]>;
  /** A finger is on a draggable tile (true) or let go (false): the screen stops scrolling meanwhile. */
  onGrab?: (on: boolean) => void;
  /** Long-press a tile: its detail card. */
  onCellInfo: (cell: number) => void;
}) {
  const tl = useTileLook();
  const n = view.n;
  const cell = cellSize(size, n);
  // Move by drag: the tile being dragged, for its landing preview (T-0660).
  const [moveSrc, setMoveSrc] = useState<number | null>(null);
  const moveItem = helperMode === 'move' && moveSrc != null && view.board[moveSrc] ? (items.get(view.board[moveSrc]!) ?? null) : null;
  const open = useMemo(() => view.board.map((c) => c == null), [view.board]);
  // Move's real targets (T-0665): the tiles the picked or dragged tile
  // combines with, besides the empty squares.
  const moveSource = moveSrc ?? moveFrom;
  const partners = helperMode === 'move' && moveSource != null ? (onOk?.[`board:${moveSource}`] ?? NO_CELLS) : NO_CELLS;
  const landing = useAnimatedStyle(() => {
    const h = drag.hover.get();
    const on = h >= 0 && h < open.length && open[h];
    const at = on ? h : 0;
    return {
      opacity: on ? 0.5 : 0,
      transform: [
        { translateX: BOARD_PAD + (at % n) * (cell + BOARD_GAP) },
        { translateY: BOARD_PAD + Math.floor(at / n) * (cell + BOARD_GAP) },
      ],
    };
  });
  const challenge = !!view.missions?.some((m) => m.challenge);
  // Touching tiles join (T-0808, T-0810): every tile but the one being moved.
  const joinBoard = useMemo(
    () => (tl.join ? view.board.map((id, i) => (i === moveSource ? null : id)) : null),
    [tl.join, view.board, moveSource],
  );
  // In a look that joins by a shared line, every board tile reaches half the gap on all sides,
  // joined or not, so all are one size and rows line up (T-0810).
  const reach = tl.join === 'lead' || tl.join === 'stack' ? BOARD_GAP / 2 : 0;
  return (
    <Animated.View
      ref={boardRef}
      accessibilityLabel={challenge ? 'Board, challenge' : 'Board'}
      style={[
        styles.board,
        // A challenge (T-0724) frames the board in the warning colour on a tinted ground.
        { width: size, height: size, borderColor: challenge ? colors.bad : 'transparent', backgroundColor: challenge ? `${colors.bad}24` : colors.soft },
      ]}>
      {challenge ? <Glow color={colors.bad} radius={4} ring={1.5} blur={18} pace={CHALLENGE_PACE} /> : null}
      {joinBoard && tl.join === 'link' ? <LinkLayer board={joinBoard} n={n} cell={cell} look={tl} items={items} /> : null}
      {view.board.map((id, i) => {
        const ghost = fx.ghosts[i]?.id;
        const member = fx.trace && !fx.trace.solo && fx.trace.members.includes(i) ? tierStyle(tl, fx.trace.tier).signature : null;
        const shownId = ghost ?? id;
        const c = view.crumb[i];
        const warn = id && c && c.id === id ? (c.warn ?? 0) : 0;
        const p = preview?.[String(i)];
        return (
          <Cell
            key={i}
            index={i}
            n={n}
            size={cell}
            sides={joinBoard && joinBoard[i] != null ? neighbourMask(joinBoard, n, i) : 0}
            reach={joinBoard && joinBoard[i] != null ? reach : 0}
            // An empty square reaches too, so the board is one even grid (T-0811); `near`: its sides by a tile.
            gridReach={id == null && !ghost ? reach : 0}
            near={reach && id == null && !ghost ? neighbourMask(view.board, n, i) : 0}
            item={shownId ? (items.get(shownId) ?? null) : null}
            empty={id == null && !ghost}
            cellFx={fx.cells[i]?.fx ?? null}
            fxKey={fx.cells[i]?.key ?? 0}
            float={fx.floats[i] ?? null}
            member={member}
            memberKey={member ? fx.trace!.key : 0}
            previewItem={p?.out && id == null ? (items.get(p.out) ?? null) : null}
            previewAlts={p?.n ?? 0}
            canDrop={!!p && (id == null ? !!p.out : !!p.on)}
            pending={pendingCell === i}
            promote={id != null && promote.includes(i) ? (promoteN?.[i] ?? 1) : 0}
            crumbleLeft={warn}
            shored={view.shored[i] === true}
            mode={helperMode}
            moving={moveFrom === i}
            movePicked={moveFrom != null}
            partner={partners.includes(i)}
            moveOk={onOk?.[`board:${i}`] ?? NO_CELLS}
            open={open}
            onMoveSrc={setMoveSrc}
            hinted={hintCells?.includes(i) ?? false}
            tut={tutCells == null ? 0 : tutCells.includes(i) ? 1 : -1}
            hover={drag.hover}
            colors={colors}
            reduceMotion={reduceMotion}
            onTap={onCellTap}
            onInfo={onCellInfo}
            drag={drag}
            onMoveDrop={onMoveDrop}
            onGrab={onGrab}
          />
        );
      })}
      {moveItem ? (
        <Animated.View pointerEvents="none" style={[styles.landing, { width: cell, height: cell }, landing]}>
          <TileFace item={moveItem} size={cell} label={false} faded />
        </Animated.View>
      ) : null}
      {fx.trace ? <ChainOverlay key={fx.trace.key} trace={fx.trace} n={n} cell={cell} reduceMotion={reduceMotion} /> : null}
    </Animated.View>
  );
}

/**
 * Neon's links (T-0808): a glowing bar in the gap between two touching tiles, half its width
 * in each tile's colour.
 */
function LinkLayer({ board, n, cell, look, items }: { board: readonly (string | null)[]; n: number; cell: number; look: TileLook; items: ReadonlyMap<string, CatalogItem> }) {
  const at = (i: number) => ({ x: BOARD_PAD + (i % n) * (cell + BOARD_GAP), y: BOARD_PAD + Math.floor(i / n) * (cell + BOARD_GAP) });
  const glow = (i: number) => {
    const it = items.get(board[i]!);
    return it ? tierStyle(look, it.tier).edge : look.ink;
  };
  // A bar along the gap, a third of the tile long: a strip on each side, in that tile's colour.
  const len = Math.round(cell * 0.4);
  const t = BOARD_GAP / 2;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {boardJoins(board, n).pairs.map(({ a, b, dir }) => {
        const p = at(a);
        const mid = (cell - len) / 2;
        const parts =
          dir === 'h'
            ? [
                { left: p.x + cell, top: p.y + mid, width: t, height: len, c: glow(a) },
                { left: p.x + cell + t, top: p.y + mid, width: t, height: len, c: glow(b) },
              ]
            : [
                { left: p.x + mid, top: p.y + cell, width: len, height: t, c: glow(a) },
                { left: p.x + mid, top: p.y + cell + t, width: len, height: t, c: glow(b) },
              ];
        return parts.map((q, k) => (
          <View
            key={`${a}-${b}-${k}`}
            style={{ position: 'absolute', left: q.left, top: q.top, width: q.width, height: q.height, backgroundColor: q.c, boxShadow: `0 0 8px ${q.c}` }}
          />
        ));
      })}
    </View>
  );
}

/**
 * An empty square in a look whose tiles reach half the gap (T-0811): it reaches too, so its
 * edges line up with the tiles'. Toward another empty square its dashed edge is half width
 * (the two make one line), toward a tile there is none (the tile's outline is the line), and
 * on the board's edge it is whole.
 */
function gridStyle(index: number, n: number, size: number, reach: number, near: number) {
  const edge = boardEdges(n, index);
  const line = 1.5;
  const bw = (bit: number) => (near & bit ? 0 : edge & bit ? line : line / 2);
  return {
    width: size + 2 * reach,
    height: size + 2 * reach,
    margin: -reach,
    borderRadius: 0,
    borderTopWidth: bw(SIDE_N),
    borderRightWidth: bw(SIDE_E),
    borderBottomWidth: bw(SIDE_S),
    borderLeftWidth: bw(SIDE_W),
  };
}

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/**
 * The web's ChainOverlay: arcs from each step's ingredients to its output,
 * drawn step by step across a chain, then fading. A single combine gets the
 * lighter, faster solo variant.
 */
function ChainOverlay({ trace, n, cell, reduceMotion }: { trace: Trace; n: number; cell: number; reduceMotion: boolean }) {
  const tl = useTileLook();
  const centre = (i: number) => ({
    x: BOARD_PAD + (i % n) * (cell + BOARD_GAP) + cell / 2,
    y: BOARD_PAD + Math.floor(i / n) * (cell + BOARD_GAP) + cell / 2,
  });
  const stroke = tierStyle(tl, trace.tier).signature;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width="100%" height="100%">
        {trace.steps.map((step, si) => {
          const to = centre(step.to);
          return [
            ...step.from.map((fromCell, fi) => {
              if (fromCell === step.to) return null;
              const from = centre(fromCell);
              // Curved: the midpoint offset perpendicular so parallel arcs don't overlap.
              const dx = to.x - from.x;
              const dy = to.y - from.y;
              const len = Math.hypot(dx, dy) || 1;
              const bend = 14 + fi * 6;
              const cx = (from.x + to.x) / 2 + (-dy / len) * bend;
              const cy = (from.y + to.y) / 2 + (dx / len) * bend;
              return (
                <Arc
                  key={`${si}-${fi}`}
                  d={`M ${from.x} ${from.y} Q ${cx} ${cy} ${to.x} ${to.y}`}
                  stroke={stroke}
                  delay={step.drawAt}
                  solo={trace.solo}
                  reduceMotion={reduceMotion}
                />
              );
            }),
            <Node key={`${si}-n`} x={to.x} y={to.y} fill={stroke} delay={step.drawAt + 150} solo={trace.solo} reduceMotion={reduceMotion} />,
          ];
        })}
      </Svg>
    </View>
  );
}

function useKeyframe(delay: number, duration: number, reduceMotion: boolean) {
  const p = useSharedValue(reduceMotion ? 0.5 : 0);
  useEffect(() => {
    if (!reduceMotion) p.set(withDelay(delay, withTiming(1, { duration, easing: Easing.out(Easing.quad) })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return p;
}

function Arc({ d, stroke, delay, solo, reduceMotion }: { d: string; stroke: string; delay: number; solo: boolean; reduceMotion: boolean }) {
  const p = useKeyframe(delay, solo ? 520 : 1100, reduceMotion);
  const props = useAnimatedProps(() => {
    const v = p.get();
    if (reduceMotion) return { strokeDashoffset: 0, opacity: solo ? 0.4 : 0.55 };
    return solo
      ? { strokeDashoffset: interpolate(v, [0, 0.45, 1], [200, 0, 0], 'clamp'), opacity: interpolate(v, [0, 0.25, 0.45, 1], [0, 0.85, 0.85, 0], 'clamp') }
      : { strokeDashoffset: interpolate(v, [0, 0.22, 1], [200, 0, 0], 'clamp'), opacity: interpolate(v, [0, 0.18, 0.22, 0.7, 1], [0, 1, 1, 0.85, 0], 'clamp') };
  });
  return (
    <AnimatedPath
      d={d}
      fill="none"
      stroke={stroke}
      strokeWidth={solo ? 1.5 : 3}
      strokeLinecap="round"
      strokeDasharray={[200, 200]}
      animatedProps={props}
    />
  );
}

function Node({ x, y, fill, delay, solo, reduceMotion }: { x: number; y: number; fill: string; delay: number; solo: boolean; reduceMotion: boolean }) {
  const p = useKeyframe(delay, solo ? 520 : 1100, reduceMotion);
  const r = solo ? 3 : 5;
  const props = useAnimatedProps(() => {
    const v = p.get();
    if (reduceMotion) return { r, opacity: solo ? 0.5 : 0.6 };
    return solo
      ? { r: r * interpolate(v, [0, 0.35, 1], [0.3, 1.2, 1], 'clamp'), opacity: interpolate(v, [0, 0.35, 1], [0, 0.9, 0], 'clamp') }
      : { r: r * interpolate(v, [0, 0.22, 0.4, 1], [0.3, 1.4, 1, 1], 'clamp'), opacity: interpolate(v, [0, 0.22, 0.4, 1], [0, 1, 1, 0], 'clamp') };
  });
  return <AnimatedCircle cx={x} cy={y} fill={fill} stroke={TileInk} strokeWidth={1} animatedProps={props} />;
}

const Cell = memo(function Cell({
  index,
  n,
  size,
  sides = 0,
  reach = 0,
  gridReach = 0,
  near = 0,
  item,
  empty,
  cellFx,
  fxKey,
  float,
  member,
  memberKey,
  previewItem,
  previewAlts,
  canDrop,
  pending,
  promote,
  crumbleLeft,
  shored,
  mode,
  moving,
  movePicked = false,
  partner = false,
  moveOk = NO_CELLS,
  open = NO_OPEN,
  onMoveSrc,
  hinted,
  tut,
  hover,
  colors,
  reduceMotion,
  onTap,
  onInfo,
  drag,
  onMoveDrop,
  onGrab,
}: {
  drag: DragShared;
  onMoveDrop?: (from: number, to: number) => void;
  onGrab?: (on: boolean) => void;
  index: number;
  n: number;
  size: number;
  /** Touching tiles this one joins (a side mask, T-0808); 0 in a look that doesn't join. */
  sides?: number;
  /** How far this tile reaches past its square on every side (T-0810): half the gap in a look that joins by a shared line. */
  reach?: number;
  /** An empty square's reach in such a look (T-0811), and which of its sides have a tile next to them. */
  gridReach?: number;
  near?: number;
  item: CatalogItem | null;
  empty: boolean;
  cellFx: CellFx | null;
  fxKey: number;
  float: Fx['floats'][number] | null;
  /** In a chain's trace: the aura's tier colour. */
  member: string | null;
  memberKey: number;
  previewItem: CatalogItem | null;
  previewAlts: number;
  canDrop: boolean;
  pending: boolean;
  /** How many things a tap can make of this tile (0: none). */
  promote: number;
  crumbleLeft: number;
  shored: boolean;
  mode: HelperMode | null;
  moving: boolean;
  /** Move helper: a source tile is picked, so the empty squares are the targets. */
  movePicked?: boolean;
  /** Move: this tile combines with the picked or dragged one (T-0665). */
  partner?: boolean;
  /** Move: the tiles this one would combine with if moved (its drag's ✓). */
  moveOk?: readonly number[];
  /** Which squares are empty, for the Move drag's verdict. */
  open?: readonly boolean[];
  /** Move by drag: this cell's tile is up (its index) or let go (null). */
  onMoveSrc?: (cell: number | null) => void;
  hinted: boolean;
  /** Tutorial outline: 1 outlined, -1 dimmed, 0 neither. */
  tut: number;
  hover: SharedValue<number>;
  colors: Palette;
  reduceMotion: boolean;
  onTap: (cell: number) => void;
  onInfo: (cell: number) => void;
}) {
  const scale = useSharedValue(1);
  const shake = useSharedValue(0);
  const fade = useSharedValue(1);
  const pulse = useSharedValue(1);
  const rise = useSharedValue(0);
  const lift = useSharedValue(0);
  const turn = useSharedValue(0);
  const ring = useSharedValue(0);
  const halo = useSharedValue(0);
  const aura = useSharedValue(0);
  // The player's look decides how a tile lands, crumbles and is found (T-0798); Classic is the web's.
  const tl = useTileLook();
  const fx = lookFx(tl);

  // The web's per-cell keyframes (globals.css .cbc.placed/.fuse/.cbpopc/...),
  // one run per effect patch for this cell.
  useEffect(() => {
    if (!cellFx) return;
    scale.set(1);
    shake.set(0);
    fade.set(1);
    lift.set(0);
    turn.set(0);
    ring.set(0);
    if (reduceMotion) {
      if (cellFx === 'crumble' || cellFx === 'ship') fade.set(withTiming(0, { duration: 120 }));
      return;
    }
    const io = Easing.inOut(Easing.quad);
    const ein = Easing.in(Easing.quad);
    switch (cellFx) {
      case 'placed':
        if (fx.place === 'bounce') {
          // Overshoot and settle, like something springy dropped in.
          scale.set(0.62);
          scale.set(withTiming(1, { duration: 400, easing: Easing.bezier(0.25, 1.9, 0.45, 0.85) }));
        } else if (fx.place === 'snap') {
          // Two hard steps, no easing: a sprite landing.
          scale.set(1.2);
          scale.set(withSequence(withDelay(70, withTiming(1.08, { duration: 0 })), withDelay(70, withTiming(1, { duration: 0 }))));
        } else if (fx.place === 'float') {
          // Fades in and settles, light as paper.
          fade.set(0.15);
          scale.set(1.07);
          lift.set(-4);
          fade.set(withTiming(1, { duration: 340, easing: Easing.out(Easing.quad) }));
          scale.set(withTiming(1, { duration: 380, easing: Easing.out(Easing.cubic) }));
          lift.set(withTiming(0, { duration: 380, easing: Easing.out(Easing.cubic) }));
        } else {
          // cbdrop .22s ease-out
          scale.set(1.18);
          scale.set(withTiming(1, { duration: 220, easing: Easing.out(Easing.quad) }));
        }
        break;
      case 'fuse': // cbfuse .3s, with the accent ring
        ring.set(1);
        scale.set(withSequence(withTiming(0.88, { duration: 150, easing: io }), withTiming(1, { duration: 150, easing: io })));
        break;
      case 'pop': // cbpop .42s cubic-bezier(.2,.9,.3,1.5)
        scale.set(0.4);
        scale.set(withTiming(1, { duration: 420, easing: Easing.bezier(0.2, 0.9, 0.3, 1.5) }));
        break;
      case 'discover': // cbdiscpulse + cbspark .72s
        halo.set(0);
        halo.set(withTiming(1, { duration: 720, easing: Easing.out(Easing.quad) }));
        break;
      case 'nope': // cbshake .35s
        shake.set(
          withSequence(
            withTiming(-4, { duration: 70 }),
            withTiming(4, { duration: 70 }),
            withTiming(-4, { duration: 70 }),
            withTiming(4, { duration: 70 }),
            withTiming(0, { duration: 70 }),
          ),
        );
        break;
      case 'crumble':
        if (fx.crumble === 'peel') {
          // A sticker lifting off by a corner.
          turn.set(withTiming(22, { duration: 430, easing: ein }));
          lift.set(withTiming(-16, { duration: 430, easing: ein }));
          scale.set(withSequence(withTiming(1.06, { duration: 140 }), withTiming(0.85, { duration: 290, easing: ein })));
          fade.set(withSequence(withTiming(1, { duration: 160 }), withTiming(0, { duration: 270, easing: ein })));
          break;
        }
        if (fx.crumble === 'glitch') {
          // Jitters and flickers out, like a bad signal.
          shake.set(withSequence(...[3, -4, 2, -3, 4, -2, 0].map((x, i) => withDelay(i ? 50 : 0, withTiming(x, { duration: 0 })))));
          fade.set(withSequence(...[1, 0.3, 0.9, 0.15, 0.7, 0].map((o, i) => withDelay(i ? 60 : 0, withTiming(o, { duration: 0 })))));
          break;
        }
        // cbcrumble .45s ease-in
        turn.set(withSequence(withTiming(-6, { duration: 135, easing: ein }), withTiming(12, { duration: 315, easing: ein })));
        scale.set(withSequence(withTiming(0.95, { duration: 135, easing: ein }), withTiming(0.4, { duration: 315, easing: ein })));
        lift.set(withSequence(withTiming(0, { duration: 135 }), withTiming(10, { duration: 315, easing: ein })));
        fade.set(withSequence(withTiming(1, { duration: 135 }), withTiming(0, { duration: 315, easing: ein })));
        break;
      case 'ship': // cbship .38s ease-in
        lift.set(withTiming(-30, { duration: 380, easing: ein }));
        scale.set(withTiming(0.6, { duration: 380, easing: ein }));
        fade.set(withTiming(0, { duration: 380, easing: ein }));
        break;
    }
    // Runs when this cell's next effect patch arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fxKey]);

  // The fuse ring lasts as long as the patch.
  useEffect(() => {
    if (cellFx !== 'fuse') ring.set(0);
  }, [cellFx, ring]);

  // A chain member's aura (cbchainmember 1.4s), not over its own effect.
  useEffect(() => {
    if (!memberKey || reduceMotion) return;
    aura.set(0);
    aura.set(withTiming(1, { duration: 1400, easing: Easing.out(Easing.quad) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberKey]);

  // A new tile here (or none) starts from rest.
  useEffect(() => {
    if (cellFx) return;
    scale.set(1);
    fade.set(1);
    shake.set(0);
    lift.set(0);
    turn.set(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.name]);

  // cbrise .9s ease-out: in from below, up and away.
  useEffect(() => {
    if (!float) return;
    rise.set(reduceMotion ? 0.3 : 0);
    if (!reduceMotion) rise.set(withTiming(1, { duration: 900, easing: Easing.out(Easing.quad) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [float?.key]);

  // Waiting on the server: the tile breathes until the answer lands.
  useEffect(() => {
    if (pending && !reduceMotion) {
      pulse.set(withRepeat(withTiming(0.6, { duration: 260 }), -1, true));
    } else {
      cancelAnimation(pulse);
      pulse.set(1);
    }
  }, [pending, reduceMotion, pulse]);

  // Move helper by drag: the tile follows the finger, starting at once (no
  // long press), and lands on the cell it's let go over.
  const mx = useSharedValue(0);
  const my = useSharedValue(0);
  // The Move drag's verdict on its name tag (T-0665), as tray drags have.
  const verdict = useSharedValue(0);
  const vpop = useSharedValue(1);
  const movable = mode === 'move' && item != null && !empty;
  const grab = (on: boolean) => {
    onMoveSrc?.(on ? index : null);
    onGrab?.(on);
  };
  const drop = (to: number) => onMoveDrop?.(index, to);
  const tick = () => haptic('over');
  const movePan = usePanGesture({
    enabled: movable,
    minDistance: 4,
    onBegin: () => {
      'worklet';
      scheduleOnRN(grab, true);
    },
    onUpdate: (e) => {
      'worklet';
      mx.set(e.translationX);
      my.set(e.translationY);
      const b = measure(drag.boardRef);
      const at = b ? cellAt(e.absoluteX, e.absoluteY, b.pageX, b.pageY, b.width, drag.n) : -1;
      // A tick each time the finger crosses onto a new square (T-0660).
      if (at >= 0 && at !== index && at !== drag.hover.get()) scheduleOnRN(tick);
      drag.hover.set(at);
      const v = at < 0 || at === index ? 0 : open[at] || moveOk.includes(at) ? 1 : 2;
      if (v !== verdict.get()) {
        verdict.set(v);
        if (v) {
          vpop.set(0.4);
          vpop.set(withTiming(1, { duration: 180, easing: Easing.out(Easing.quad) }));
        }
      }
    },
    onDeactivate: () => {
      'worklet';
      const to = drag.hover.get();
      drag.hover.set(-1);
      verdict.set(0);
      mx.set(withTiming(0, { duration: 120 }));
      my.set(withTiming(0, { duration: 120 }));
      if (to >= 0) scheduleOnRN(drop, to);
    },
    onFinalize: () => {
      'worklet';
      scheduleOnRN(grab, false);
    },
  });
  const content = useAnimatedStyle(() => ({
    opacity: fade.get() * pulse.get(),
    zIndex: mx.get() !== 0 || my.get() !== 0 ? 50 : 0,
    transform: [
      { translateX: shake.get() + mx.get() },
      { translateY: lift.get() + my.get() },
      { rotate: `${turn.get()}deg` },
      { scale: scale.get() * (mx.get() !== 0 || my.get() !== 0 ? 1.1 : 1) },
    ],
  }));
  // The whole cell rises while its tile is dragged (T-0658): a zIndex on
  // the tile alone only orders it inside its own cell, so later cells drew
  // over it.
  // A score float or the discover sparkle spills past the cell, so the cell
  // rises while one shows too, or later cells cover it (T-0678). A drag
  // still rises higher.
  const spills = float != null || cellFx === 'discover';
  const gridAbove = reach > 0 && !empty;
  const cellLift = useAnimatedStyle(() => {
    const up = mx.get() !== 0 || my.get() !== 0;
    // An empty square that reaches (T-0811) stays under the tiles, so it never covers their shadows.
    const z = up ? 50 : spills ? 40 : gridAbove ? 1 : 0;
    return { zIndex: z, elevation: z };
  });
  const fuseRing = useAnimatedStyle(() => ({ opacity: ring.get() }));
  // Moved by drag: the name rides above the tile, clear of the finger (T-0650).
  const nameTag = useAnimatedStyle(() => ({ bottom: size + 8, opacity: mx.get() !== 0 || my.get() !== 0 ? 1 : 0 }));
  const haloA = useAnimatedStyle(() => {
    const h = halo.get();
    return { opacity: h === 0 ? 0 : interpolate(h, [0, 0.4, 1], [0.7, 0.55, 0]), transform: [{ scale: interpolate(h, [0, 0.4, 1], [1, 1.2, 1.55]) }] };
  });
  const haloB = useAnimatedStyle(() => {
    const h = halo.get();
    return { opacity: h === 0 ? 0 : interpolate(h, [0, 0.4, 1], [0.35, 0.18, 0]), transform: [{ scale: interpolate(h, [0, 0.4, 1], [1, 1.45, 1.95]) }] };
  });
  const spark = useAnimatedStyle(() => {
    const h = halo.get();
    return { opacity: h === 0 ? 0 : interpolate(h, [0, 0.22, 1], [0, 0.45, 0]), transform: [{ scale: interpolate(h, [0, 0.22, 1], [0.6, 1.05, 1.2]) }] };
  });
  const auraStyle = useAnimatedStyle(() => {
    const a = aura.get();
    return { opacity: a === 0 || a === 1 ? 0 : interpolate(a, [0, 0.25, 1], [0.3, 0.75, 0]) };
  });
  const accent = colors.accent;
  // A look can light the discovery in the tile's own tier colour (T-0798).
  const tint = fx.halo === 'tier' && item ? tierStyle(tl, item.tier).signature : null;
  const haloTint = tint ? { borderColor: tint } : null;
  const sparkTint = tint ? { backgroundColor: tint } : null;
  // The square under a dragged tile (T-0660): tinted, ringed, glowing and a
  // touch bigger, so it reads apart from the thin candidate outlines.
  const hoverOn = useDerivedValue<number>(() =>
    reduceMotion ? (hover.get() === index ? 1 : 0) : withTiming(hover.get() === index ? 1 : 0, { duration: 110 }),
  );
  const hoverRing = useAnimatedStyle(() => {
    const t = hoverOn.get();
    return { opacity: t, transform: [{ scale: 1 + 0.06 * t }] };
  });
  const floatStyle = useAnimatedStyle(() => {
    const r = rise.get();
    return { opacity: interpolate(r, [0, 0.2, 1], [0, 1, 0]), transform: [{ translateY: interpolate(r, [0, 1], [6, -22]) }] };
  });

  const targetable =
    (mode === 'clear' || mode === 'pluck') ? !empty : mode === 'shore' ? crumbleLeft > 0 && !shored : false;
  // Candidates get a thin outline (T-0660). Move: tiles until a source is
  // picked, then (and during any drag) only the empty squares it can land on.
  const candIdle = mode === 'move' ? (movePicked ? empty || partner : !empty) && !moving : canDrop || hinted || targetable;
  const candDrag = mode === 'move' ? empty || partner : canDrop || hinted || targetable;
  const cand = useAnimatedStyle(() => {
    const h = hover.get();
    return { opacity: h === index ? 0 : (h === -1 ? candIdle : candDrag) ? 1 : 0 };
  });
  const label = item && !empty
    ? `${cap(item.name)}, ${tierWord(item.tier)}${moving ? ', selected to move' : ''}${promote ? ', tap to transform' : ''}${
        shored ? ', shored' : crumbleLeft > 0 ? `, crumbling, gone in ${crumbleLeft} turns` : ''
      }`
    : previewItem
      ? `Empty. Placing here makes ${cap(previewItem.name)}`
      : `Empty, row ${Math.floor(index / n) + 1}, column ${(index % n) + 1}`;

  return (
    <GestureDetector gesture={movePan}>
      <Animated.View style={cellLift}>
      <Pressable
        onPress={() => onTap(index)}
        onLongPress={item && !empty ? () => onInfo(index) : undefined}
        delayLongPress={450}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected: moving }}
        testID={`combine-cell-${index}`}
        style={[
          styles.cell,
          { width: size, height: size },
          empty && { borderColor: colors.line, borderStyle: 'dashed', backgroundColor: colors.surface },
          empty && gridReach ? gridStyle(index, n, size, gridReach, near) : null,

          tut < 0 && { opacity: 0.35 },
        ]}>
        {moving ? <Glow color={accent} radius={5} ring={3} style={styles.pulseRing} /> : null}
        <Glow color={accent} radius={5} ring={3} breathe={false} level={hoverOn} style={styles.hoverGlow} />
        {tut > 0 ? <Glow color={accent} radius={3} style={styles.tutRing} /> : null}
        <Animated.View style={[StyleSheet.absoluteFill, styles.center, content]}>
          {item && !empty ? (
            <TileFace
              item={item}
              size={size}
              piece={(index % n) + Math.floor(index / n)}
              flat={boardEdges(n, index)}
              under={tl.join === 'stack' && (sides & SIDE_N) !== 0}
              join={reach ? { sides, reach } : undefined}
              crumbling={crumbleLeft > 0 && !shored && !cellFx}
              style={[
                moving && { boxShadow: `3px 5px 0 ${TileInk}`, transform: [{ translateY: -3 }] },
              ]}>
              {crumbleLeft > 0 && !shored ? (
                <View style={[styles.badge, reach ? styles.crkIn : styles.crk, { backgroundColor: colors.bad }]}>
                  <Text style={styles.badgeText}>{crumbleLeft}</Text>
                </View>
              ) : null}
              {shored ? (
                <View style={[styles.badge, reach ? styles.crkIn : styles.crk, { backgroundColor: colors.good }]}>
                  <Text style={styles.badgeText}>⌂</Text>
                </View>
              ) : null}
              {promote > 0 ? (
                <View style={[styles.pmk, { backgroundColor: colors.accent }]}>
                  <Svg width={9} height={9} viewBox="0 0 10 10" fill="none" stroke="#FFFFFF" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
                    <Path d="M5 8.5 L5 2 M2 4.5 L5 2 L8 4.5" />
                  </Svg>
                  {promote > 1 ? <Text style={styles.pmkText}>{promote}</Text> : null}
                </View>
              ) : null}
            </TileFace>
          ) : null}
          {movable && item ? <DragName name={item.name} style={nameTag} verdict={verdict} pop={vpop} bad={colors.bad} /> : null}
          {item && !empty ? null : previewItem ? (
            <View style={styles.center}>
              <TileFace item={previewItem} size={size * 0.72} label={false} faded piece={(index % n) + Math.floor(index / n)} flat={boardEdges(n, index)} />
              {previewAlts > 1 ? <Text style={[styles.alts, { color: accent }]}>+{previewAlts - 1}</Text> : null}
            </View>
          ) : null}
        </Animated.View>
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, empty ? styles.candEmpty : styles.candTile, { borderColor: accent }, cand]}
        />
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.ring, { borderColor: accent, backgroundColor: `${accent}2E` }, hoverRing]} />
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.fuseRing, { borderColor: accent }, fuseRing]} />
        {member && !cellFx ? <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.aura, { borderColor: member, boxShadow: `0 0 12px ${member}` }, auraStyle]} /> : null}
        {cellFx === 'discover' ? (
          <>
            <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.halo, haloTint, haloA]} />
            <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.halo, haloTint, haloB]} />
            <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.spark, sparkTint, spark]} />
            {fx.burst !== 'none' && item && !reduceMotion ? (
              <Burst kind={fx.burst} size={size} progress={halo} colors={fx.burst === 'confetti' ? lookPalette(tl) : [tierStyle(tl, item.tier).signature, tierStyle(tl, item.tier).ink]} />
            ) : null}
          </>
        ) : null}
        {float ? (
          <Animated.View pointerEvents="none" style={[styles.float, floatStyle]}>
            <Text
              style={[
                styles.floatText,
                float.tone === 'ship'
                  ? { color: TileInk, backgroundColor: TierFill.M, borderColor: TileInk }
                  : { color: float.tone === 'nope' ? colors.bad : colors.good, backgroundColor: colors.surface, borderColor: float.tone === 'nope' ? colors.bad : colors.good },
              ]}>
              {float.text}
            </Text>
          </Animated.View>
        ) : null}
      </Pressable>
      </Animated.View>
    </GestureDetector>
  );
});

/**
 * A discovery's burst (T-0798): eight bits fly out from the tile on the halo's own
 * progress and fade. Confetti spins squares in the look's tier colours; sparkle sends
 * diamonds in the tile's colour; pixels step out square by square, no easing.
 */
function Burst({ kind, size, progress, colors }: { kind: 'confetti' | 'sparkle' | 'pixels'; size: number; progress: SharedValue<number>; colors: string[] }) {
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.burst]}>
      {Array.from({ length: 8 }, (_, i) => (
        <Bit key={i} i={i} kind={kind} size={size} progress={progress} color={colors[i % colors.length]} />
      ))}
    </View>
  );
}

function Bit({ i, kind, size, progress, color }: { i: number; kind: 'confetti' | 'sparkle' | 'pixels'; size: number; progress: SharedValue<number>; color: string }) {
  const angle = (i / 8) * Math.PI * 2 + (kind === 'pixels' ? 0 : 0.35);
  const reach = size * (kind === 'sparkle' ? 0.95 : 0.85) * (i % 2 ? 0.8 : 1);
  const bit = Math.max(4, Math.round(size * (kind === 'sparkle' ? 0.11 : 0.1)));
  const style = useAnimatedStyle(() => {
    const raw = progress.get();
    const h = kind === 'pixels' ? Math.floor(raw * 5) / 5 : raw;
    const out = kind === 'pixels' ? h : 1 - (1 - h) * (1 - h);
    return {
      opacity: raw === 0 ? 0 : interpolate(h, [0, 0.1, 0.7, 1], [0, 1, 1, 0]),
      transform: [
        { translateX: Math.cos(angle) * reach * out },
        { translateY: Math.sin(angle) * reach * out + (kind === 'confetti' ? h * h * size * 0.35 : 0) },
        { rotate: kind === 'confetti' ? `${h * (i % 2 ? 300 : -300)}deg` : kind === 'sparkle' ? '45deg' : '0deg' },
        { scale: kind === 'sparkle' ? interpolate(h, [0, 0.3, 1], [0.4, 1.2, 0.5]) : 1 },
      ],
    };
  });
  return (
    <Animated.View
      style={[
        { position: 'absolute', left: size / 2 - bit / 2, top: size / 2 - bit / 2, width: bit, height: bit, backgroundColor: color },
        kind === 'confetti' && { height: bit * 0.6, borderRadius: 1 },
        style,
      ]}
    />
  );
}

const NO_CELLS: readonly number[] = [];
const NO_OPEN: readonly boolean[] = [];

const TIER_WORD = { F: 'fundamental', N: 'natural', M: 'material', C: 'component', P: 'product', S: 'system' } as const;
const tierWord = (t: keyof typeof TIER_WORD) => TIER_WORD[t];

const styles = StyleSheet.create({
  /** The picked-up tile's glow sits round its lifted face. */
  pulseRing: { top: -6, left: -3, right: -3, bottom: 0, zIndex: 2 },
  tutRing: { zIndex: 1 },
  board: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: BOARD_GAP,
    padding: BOARD_PAD,
    borderWidth: BOARD_BORDER,
    borderRadius: 4,
    alignSelf: 'center',
  },
  cell: { borderRadius: 3, borderWidth: 1.5, borderColor: 'transparent' },
  center: { alignItems: 'center', justifyContent: 'center' },
  ring: { borderWidth: 3, borderRadius: 5, margin: -3 },
  hoverGlow: { margin: -3, zIndex: 3 },
  /** Candidate outlines (T-0660): thin, over the empty square's own dashes or just outside a tile. */
  candEmpty: { borderWidth: 1.5, borderRadius: 3, borderStyle: 'dashed' },
  candTile: { borderWidth: 1.5, borderRadius: 4, margin: -2.5 },
  landing: { position: 'absolute', top: 0, left: 0, zIndex: 10, alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute',
    minWidth: 15,
    height: 15,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
    borderWidth: 1,
    borderColor: TileInk,
  },
  crk: { top: -5, right: -5 },
  // A tile that reaches its neighbours (T-0810) keeps its badge inside, where no neighbour covers it.
  crkIn: { top: 3, right: 3 },
  pmk: {
    position: 'absolute',
    top: 2,
    left: 2,
    minWidth: 14,
    height: 14,
    paddingHorizontal: 3,
    borderRadius: 7,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
  },
  pmkText: { fontFamily: Fonts.bold, fontSize: 9.5, lineHeight: 12, color: '#FFFFFF' },
  badgeText: { fontFamily: Fonts.monoMedium, fontSize: 9, lineHeight: 12, color: '#FFFFFF' },
  alts: { position: 'absolute', bottom: 2, right: 2, fontFamily: Fonts.monoMedium, fontSize: 10 },
  fuseRing: { borderWidth: 4, borderRadius: 6, margin: -4, opacity: 0 },
  aura: { borderWidth: 3, borderRadius: 5, margin: -3 },
  halo: { borderWidth: 6, borderRadius: 6, borderColor: TileInk, zIndex: 3 },
  spark: { margin: -6, borderRadius: 999, backgroundColor: TileInk, zIndex: 4 },
  burst: { zIndex: 5, overflow: 'visible' },
  float: { position: 'absolute', top: -14, left: -20, right: -20, alignItems: 'center', zIndex: 6 },
  floatText: {
    fontFamily: Fonts.bold,
    fontSize: 13,
    lineHeight: 17,
    paddingHorizontal: 4,
    borderWidth: 1.5,
    borderRadius: 3,
    overflow: 'hidden',
  },
});
