import { memo, useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import Svg, { Path } from 'react-native-svg';

import { Text } from '@/components/text';
import { Fonts, TileInk, type Palette } from '@/constants/theme';

import type { CatalogItem, CombineView, Preview } from './api';
import { BOARD_BORDER, BOARD_GAP, BOARD_PAD, cellSize, type DragShared } from './drag';
import { cap } from './format';
import { TileFace } from './tile';
import type { CellFx, Fx, HelperMode } from './use-combine-run';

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
  drag,
  boardRef,
  size,
  colors,
  reduceMotion,
  onCellTap,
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
  drag: DragShared;
  boardRef: DragShared['boardRef'];
  size: number;
  colors: Palette;
  reduceMotion: boolean;
  onCellTap: (cell: number) => void;
  /** Long-press a tile: its detail card. */
  onCellInfo: (cell: number) => void;
}) {
  const n = view.n;
  const cell = cellSize(size, n);
  return (
    <Animated.View
      ref={boardRef}
      accessibilityLabel="Board"
      style={[styles.board, { width: size, height: size, borderColor: colors.ink, backgroundColor: colors.soft }]}>
      {view.board.map((id, i) => {
        const ghost = fx.ghosts[i];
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
            item={shownId ? (items.get(shownId) ?? null) : null}
            empty={id == null && !ghost}
            cellFx={fx.cells[i] ?? null}
            fxKey={fx.cells[i] ? fx.key : 0}
            float={fx.floats[i] ?? null}
            previewItem={p?.out && id == null ? (items.get(p.out) ?? null) : null}
            previewAlts={p?.n ?? 0}
            canDrop={!!p && (id == null ? !!p.out : !!p.on)}
            pending={pendingCell === i}
            promote={id != null && promote.includes(i) ? (promoteN?.[i] ?? 1) : 0}
            crumbleLeft={warn}
            shored={view.shored[i] === true}
            mode={helperMode}
            moving={moveFrom === i}
            hinted={hintCells?.includes(i) ?? false}
            hover={drag.hover}
            colors={colors}
            reduceMotion={reduceMotion}
            onTap={onCellTap}
            onInfo={onCellInfo}
          />
        );
      })}
    </Animated.View>
  );
}

const Cell = memo(function Cell({
  index,
  n,
  size,
  item,
  empty,
  cellFx,
  fxKey,
  float,
  previewItem,
  previewAlts,
  canDrop,
  pending,
  promote,
  crumbleLeft,
  shored,
  mode,
  moving,
  hinted,
  hover,
  colors,
  reduceMotion,
  onTap,
  onInfo,
}: {
  index: number;
  n: number;
  size: number;
  item: CatalogItem | null;
  empty: boolean;
  cellFx: CellFx | null;
  fxKey: number;
  float: string | null;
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
  hinted: boolean;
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

  // One effect per server event frame for this cell.
  useEffect(() => {
    if (!cellFx) return;
    scale.set(1);
    shake.set(0);
    fade.set(1);
    if (cellFx === 'fuse' || cellFx === 'crumble') {
      // The tile is already gone on the server; its ghost fades out.
      fade.set(withTiming(0, { duration: reduceMotion ? 120 : 240 }));
    }
    if (reduceMotion) return;
    const nudge = (d: number) =>
      withSequence(withTiming(-d, { duration: 45 }), withTiming(d, { duration: 70 }), withTiming(-d / 2, { duration: 60 }), withTiming(0, { duration: 45 }));
    switch (cellFx) {
      case 'placed':
        scale.set(withSequence(withTiming(0.9, { duration: 60 }), withSpring(1, { damping: 14, stiffness: 320 })));
        break;
      case 'pop':
        scale.set(0.55);
        scale.set(withSpring(1, { damping: 9, stiffness: 260 }));
        break;
      case 'discover':
        scale.set(withSequence(withTiming(1.16, { duration: 160 }), withSpring(1, { damping: 10, stiffness: 220 })));
        break;
      case 'fuse':
        scale.set(withTiming(0.45, { duration: 240 }));
        break;
      case 'nope':
      case 'crumble':
        shake.set(nudge(6));
        break;
    }
    // Runs when the server's next effect frame arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fxKey]);

  // A new tile here (or none) starts from rest.
  useEffect(() => {
    if (cellFx) return;
    scale.set(1);
    fade.set(1);
    shake.set(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.name]);

  useEffect(() => {
    if (float && !reduceMotion) {
      rise.set(0);
      rise.set(withTiming(1, { duration: 800 }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fxKey]);

  // Waiting on the server: the tile breathes until the answer lands.
  useEffect(() => {
    if (pending && !reduceMotion) {
      pulse.set(withRepeat(withTiming(0.6, { duration: 260 }), -1, true));
    } else {
      cancelAnimation(pulse);
      pulse.set(1);
    }
  }, [pending, reduceMotion, pulse]);

  const content = useAnimatedStyle(() => ({
    opacity: fade.get() * pulse.get(),
    transform: [{ translateX: shake.get() }, { scale: scale.get() }],
  }));
  const accent = colors.accent;
  const ring = useAnimatedStyle(() => {
    const on = hover.get() === index;
    return {
      opacity: on ? 1 : 0,
      transform: [{ scale: on ? 1.06 : 1 }],
    };
  });
  const floatStyle = useAnimatedStyle(() => ({
    opacity: 1 - rise.get(),
    transform: [{ translateY: -22 * rise.get() }],
  }));

  const targetable =
    (mode === 'clear' || mode === 'pluck') ? !empty : mode === 'shore' ? crumbleLeft > 0 && !shored : mode === 'move' ? true : false;
  const label = item && !empty
    ? `${cap(item.name)}, ${tierWord(item.tier)}${moving ? ', selected to move' : ''}${promote ? ', tap to transform' : ''}${
        shored ? ', shored' : crumbleLeft > 0 ? `, crumbling, gone in ${crumbleLeft} turns` : ''
      }`
    : previewItem
      ? `Empty. Placing here makes ${cap(previewItem.name)}`
      : `Empty, row ${Math.floor(index / n) + 1}, column ${(index % n) + 1}`;

  return (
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
        empty && canDrop && { borderColor: accent, borderStyle: 'solid', borderWidth: 2, backgroundColor: colors.bg },
      ]}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.center, content]}>
        {item && !empty ? (
          <TileFace item={item} size={size} style={[(canDrop || hinted || moving || targetable) && { boxShadow: `0 0 0 2.5px ${accent}, 2px 2px 0 ${TileInk}` }]}>
            {crumbleLeft > 0 && !shored ? (
              <View style={[styles.badge, styles.crk, { backgroundColor: colors.bad }]}>
                <Text style={styles.badgeText}>{crumbleLeft}</Text>
              </View>
            ) : null}
            {shored ? (
              <View style={[styles.badge, styles.crk, { backgroundColor: colors.good }]}>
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
        ) : previewItem ? (
          <View style={styles.center}>
            <TileFace item={previewItem} size={size * 0.72} label={false} faded />
            {previewAlts > 1 ? <Text style={[styles.alts, { color: accent }]}>+{previewAlts - 1}</Text> : null}
          </View>
        ) : null}
      </Animated.View>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.ring, { borderColor: accent }, ring]} />
      {float ? (
        <Animated.View pointerEvents="none" style={[styles.float, floatStyle]}>
          <Text style={[styles.floatText, { color: colors.ink, backgroundColor: colors.surface, borderColor: colors.ink }]}>{float}</Text>
        </Animated.View>
      ) : null}
    </Pressable>
  );
});

const TIER_WORD = { F: 'fundamental', N: 'natural', M: 'material', C: 'component', P: 'product', S: 'system' } as const;
const tierWord = (t: keyof typeof TIER_WORD) => TIER_WORD[t];

const styles = StyleSheet.create({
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
  float: { position: 'absolute', top: -6, left: 0, right: 0, alignItems: 'center', zIndex: 5 },
  floatText: {
    fontFamily: Fonts.monoMedium,
    fontSize: 12,
    lineHeight: 16,
    paddingHorizontal: 4,
    borderWidth: 1,
    borderRadius: 4,
    overflow: 'hidden',
  },
});
