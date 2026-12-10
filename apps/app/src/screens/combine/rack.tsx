import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  measure,
  useAnimatedRef,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { Text } from '@/components/text';
import { Fonts, TileInk, type Palette } from '@/constants/theme';
import { haptic } from '@/lib/haptics';

import type { CatalogItem, CombineView, ReadyRecipe, TileSource } from './api';
import { cellAt, cellCentre, type DragShared } from './drag';
import { cap } from './format';
import { Spot } from './spot';
import { TileFace } from './tile';
import type { Selected } from './use-combine-run';

const SPRING = { damping: 18, stiffness: 260 };

/**
 * A tray or hold tile that can be tapped (select, then tap a square) or
 * dragged. The drag lives on the UI thread: the tile lifts under the finger
 * at once, the cell under it lights up, and on release over a cell it snaps
 * to that cell's centre before the move is sent, so placing feels instant
 * whatever the round trip. Released anywhere else, it springs home.
 */
function DragTile({
  item,
  source,
  slot,
  size,
  label,
  selected,
  highlight,
  canDrag,
  drag,
  colors,
  reduceMotion,
  onTap,
  onPickup,
  onDrop,
  onHoldDrop,
  onRelease,
  onInfo,
  accessibilityLabel,
  badge,
  okCells,
  occupied,
  holdRoom,
}: {
  /** Occupied cells a drop here would combine on (the server's onOk). */
  okCells: readonly number[];
  /** Which cells hold a tile. */
  occupied: readonly boolean[];
  /** The hold has a free slot. */
  holdRoom: boolean;
  item: CatalogItem;
  source: TileSource;
  slot: number;
  size: number;
  label: boolean;
  selected: boolean;
  highlight: boolean;
  canDrag: boolean;
  drag: DragShared;
  colors: Palette;
  reduceMotion: boolean;
  onTap: () => void;
  onPickup: (source: TileSource, slot: number) => void;
  /** False when the drop wasn't taken: the tile springs home. */
  onDrop: (source: TileSource, slot: number, cell: number) => boolean;
  onHoldDrop: (slot: number) => void;
  /** The drag ended anywhere but a cell. */
  onRelease: () => void;
  /** Long-press: the item's detail card. */
  onInfo: () => void;
  accessibilityLabel: string;
  badge?: string;
}) {
  const ref = useAnimatedRef<Animated.View>();
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const lift = useSharedValue(0);
  /** The web's drag ghost verdict (cbghost-v): 0 none, 1 ✓, 2 ✕. */
  const verdict = useSharedValue(0);
  const vpop = useSharedValue(1);
  /** A drag just ended: swallow the press that may follow it. */
  const dragged = useRef(false);
  const { hover, boardRef, holdRef, n } = drag;

  // A different tile in this slot (or the same one back after a refused
  // move) starts at rest.
  useEffect(() => {
    tx.set(0);
    ty.set(0);
    lift.set(0);
  }, [item, tx, ty, lift]);

  const markDragged = () => {
    dragged.current = true;
  };
  const picked = () => {
    markDragged();
    haptic('pickup');
    onPickup(source, slot);
  };
  /** Hand the drop to the controller; a refused one (a move in flight with
   *  one already queued, or the board busy) goes home instead of staying
   *  parked over the cell (T-0557: the "empty tray" stall). */
  const dropped = (s: TileSource, sl: number, cell: number) => {
    if (onDrop(s, sl, cell)) return;
    tx.set(withSpring(0, SPRING));
    ty.set(withSpring(0, SPRING));
    lift.set(withSpring(0, SPRING));
  };

  const pan = usePanGesture({
    enabled: canDrag,
    minDistance: 6,
    onActivate: () => {
      'worklet';
      lift.set(withSpring(1, SPRING));
      scheduleOnRN(picked);
    },
    onUpdate: (e) => {
      'worklet';
      tx.set(e.translationX);
      ty.set(e.translationY);
      const b = measure(boardRef);
      let over = -1;
      if (b) over = cellAt(e.absoluteX, e.absoluteY, b.pageX, b.pageY, b.width, n);
      if (over < 0 && source === 'tray') {
        const h = measure(holdRef);
        if (h && e.absoluteX >= h.pageX && e.absoluteX <= h.pageX + h.width && e.absoluteY >= h.pageY && e.absoluteY <= h.pageY + h.height) {
          over = -2;
        }
      }
      hover.set(over);
      // The web's captureOver: an empty cell is always fine, a tile only if a
      // recipe fires, the hold only from the tray with room.
      const v = over >= 0 ? (occupied[over] ? (okCells.includes(over) ? 1 : 2) : 1) : over === -2 ? (holdRoom ? 1 : 2) : 0;
      if (v !== verdict.get()) {
        verdict.set(v);
        if (v) {
          vpop.set(0.4);
          vpop.set(withTiming(1, { duration: 180, easing: Easing.out(Easing.quad) }));
          scheduleOnRN(haptic, 'move');
        }
      }
    },
    onDeactivate: () => {
      'worklet';
      const target = hover.get();
      hover.set(-1);
      verdict.set(0);
      const me = measure(ref);
      const b = measure(boardRef);
      if (target >= 0 && me && b) {
        // Snap onto the cell, then hand the move to JS.
        const c = cellCentre(target, b.pageX, b.pageY, b.width, n);
        const dx = c.x - (me.pageX - tx.get() + me.width / 2);
        const dy = c.y - (me.pageY - ty.get() + me.height / 2);
        const d = reduceMotion ? 0 : 90;
        ty.set(withTiming(dy, { duration: d }));
        tx.set(
          withTiming(dx, { duration: d }, (done) => {
            if (done) scheduleOnRN(dropped, source, slot, target);
          }),
        );
        return;
      }
      if (target === -2) scheduleOnRN(onHoldDrop, slot);
      else scheduleOnRN(onRelease);
      tx.set(withSpring(0, SPRING));
      ty.set(withSpring(0, SPRING));
      lift.set(withSpring(0, SPRING));
    },
  });

  const style = useAnimatedStyle(() => ({
    zIndex: lift.get() > 0.01 ? 100 : 0,
    transform: [{ translateX: tx.get() }, { translateY: ty.get() }, { scale: 1 + 0.12 * lift.get() }],
  }));
  // The lifted tile's deeper shadow: an ink plate behind it.
  const plate = useAnimatedStyle(() => ({
    opacity: lift.get() * 0.9,
    transform: [{ translateX: 4 * lift.get() }, { translateY: 6 * lift.get() }],
  }));

  const okBadge = useAnimatedStyle(() => ({ opacity: verdict.get() === 1 ? 1 : 0, transform: [{ rotate: '5deg' }, { scale: vpop.get() }] }));
  const badBadge = useAnimatedStyle(() => ({ opacity: verdict.get() === 2 ? 1 : 0, transform: [{ rotate: '5deg' }, { scale: vpop.get() }] }));

  return (
    <GestureDetector gesture={pan}>
      <Animated.View ref={ref} style={[styles.dragTile, style]} testID={`combine-${source}-${slot}`}>
        <Animated.View pointerEvents="none" style={[styles.plate, { width: size, height: size }, plate]} />
        <Pressable
          onPress={() => {
            if (dragged.current) {
              dragged.current = false;
              return;
            }
            onTap();
          }}
          onPressIn={() => {
            dragged.current = false;
          }}
          onLongPress={() => {
            if (dragged.current) return;
            dragged.current = true;
            onInfo();
          }}
          delayLongPress={450}
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel}
          accessibilityState={{ selected }}
          accessibilityHint="Then tap a square to place it">
          <TileFace
            item={item}
            size={size}
            label={label}
            style={[
              selected && { boxShadow: `0 0 0 3px ${colors.accent}, 2px 2px 0 ${TileInk}`, transform: [{ translateY: -3 }] },
              highlight && !selected && { boxShadow: `0 0 0 2.5px ${colors.accent}, 2px 2px 0 ${TileInk}` },
            ]}>
            {badge ? (
              <View style={[styles.tool, { backgroundColor: colors.ink }]}>
                <Text style={[styles.toolText, { color: colors.bg }]}>{badge}</Text>
              </View>
            ) : null}
          </TileFace>
        </Pressable>
        <Animated.View pointerEvents="none" style={[styles.verdict, { backgroundColor: '#1B8A3A' }, okBadge]}>
          <Text style={styles.verdictText}>✓</Text>
        </Animated.View>
        <Animated.View pointerEvents="none" style={[styles.verdict, { backgroundColor: colors.bad }, badBadge]}>
          <Text style={styles.verdictText}>✕</Text>
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
}

interface RackProps {
  view: CombineView;
  items: ReadonlyMap<string, CatalogItem>;
  selected: Selected;
  canDrag: boolean;
  drag: DragShared;
  colors: Palette;
  reduceMotion: boolean;
  hintIds: ReadonlySet<string> | null;
  onSlotTap: (source: TileSource, slot: number) => void;
  onPickup: (source: TileSource, slot: number) => void;
  onDrop: (source: TileSource, slot: number, cell: number) => boolean;
  onHoldDrop: (slot: number) => void;
  onRelease: () => void;
  onInfo: (id: string) => void;
  /** Per tray/hold tile, the occupied cells a drop would combine on. */
  onOk?: Record<string, number[]>;
}

const HOLD_TILE = 36;
const NONE: readonly number[] = [];
/** Two tiles feeding into a third: "combine these" (the web's RECIPES_ICON). */
const RECIPES_ICON = 'M3 3h6v6H3zM15 3h6v6h-6zM9 15h6v6H9zM6 9v3h12V9M12 12v3';

function Icon({ d, color, size = 16 }: { d: string; color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <Path d={d} />
    </Svg>
  );
}

function Badge({ n, colors, inverted, dim }: { n: number; colors: Palette; inverted?: boolean; dim?: boolean }) {
  return (
    <View style={[styles.badge, { backgroundColor: inverted ? colors.bg : dim ? colors.line : colors.ink }]}>
      <Text style={[styles.badgeText, { color: inverted ? colors.ink : colors.bg }]}>{n}</Text>
    </View>
  );
}

/**
 * The web's `.cbholdrow` at phone width: the hold zone, the recipes button
 * (how many recipes your tiles can make now; open, its chips take the
 * hold's place and a tapped chip lights up its ingredients), then the
 * Helpers button, icon and count.
 */
export function HoldRow({
  holdRef,
  helpersLeft,
  modeActive,
  onHelpers,
  onHoldTap,
  ready,
  activeReady,
  onReady,
  spot = null,
  ...p
}: RackProps & {
  /** The tutorial's spotlight: hold, recipes or helpers. */
  spot?: string | null;
  holdRef: DragShared['holdRef'];
  helpersLeft: number;
  modeActive: boolean;
  onHelpers: () => void;
  onHoldTap: () => void;
  ready: ReadyRecipe[];
  activeReady: string | null;
  /** Tap a chip (its id), or null when the strip closes. */
  onReady: (id: string | null) => void;
}) {
  const { view, items, selected, colors, drag } = p;
  const [open, setOpen] = useState(false);
  const held = view.hold.filter((h) => h != null).length;
  const hasRoom = held < view.hold.length;
  const tapReady = selected?.source === 'tray' && hasRoom;
  const n = ready.length;
  const showChips = open && n > 0;
  const zone = useAnimatedStyle(() => ({
    borderColor: drag.hover.get() === -2 ? colors.accent : tapReady ? colors.accent : colors.line,
    backgroundColor: drag.hover.get() === -2 ? colors.soft : 'transparent',
  }));
  const close = () => {
    setOpen(false);
    onReady(null);
  };
  // Nothing left to show: close (adjusting state during render, as React advises).
  if (open && n === 0) setOpen(false);
  const helpersOff = view.over || (!modeActive && helpersLeft === 0);
  return (
    <View style={styles.holdRow}>
      {showChips ? (
        <View style={[styles.hold, styles.holdSolid, { borderColor: colors.line }]} accessibilityLabel="Recipes ready now">
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll} contentContainerStyle={styles.chips}>
            {ready.map((r) => {
              const it = r.out ? items.get(r.out) : undefined;
              const on = activeReady === r.id;
              return (
                <Pressable
                  key={r.id}
                  onPress={() => onReady(on ? null : r.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={it ? `${cap(it.name)}, ingredients ready` : 'Unknown recipe, ingredients ready'}>
                  {it ? (
                    <TileFace
                      item={it}
                      size={HOLD_TILE}
                      label={false}
                      style={on && { boxShadow: `0 0 0 2.5px ${colors.accent}, 1.5px 1.5px 0 ${TileInk}` }}
                    />
                  ) : (
                    <View
                      style={[
                        styles.chipQ,
                        { borderColor: colors.ink, backgroundColor: colors.surface },
                        on && { boxShadow: `0 0 0 2.5px ${colors.accent}` },
                      ]}>
                      <Text style={[styles.chipQText, { color: colors.muted }]}>?</Text>
                    </View>
                  )}
                </Pressable>
              );
            })}
          </ScrollView>
          <View style={[styles.holdTally, { borderLeftColor: colors.line }]}>
            <Icon d={RECIPES_ICON} color={colors.muted} size={14} />
            <Text numberOfLines={1} style={[styles.tallyText, { color: colors.muted }]}>
              {n} recipe{n === 1 ? '' : 's'}
            </Text>
          </View>
        </View>
      ) : (
        <Spot on={spot === 'hold'} colors={colors} radius={8} style={styles.spotFill}>
        <Animated.View ref={holdRef} style={[styles.hold, zone]}>
          <Pressable
            onPress={onHoldTap}
            disabled={!tapReady}
            accessibilityRole="button"
            accessibilityLabel={tapReady ? 'Hold: put the selected tile here for later' : `Hold, ${held} of ${view.hold.length} held`}
            style={styles.holdInner}>
            {view.hold.map((id, slot) => {
              const it = id ? items.get(id) : undefined;
              if (!id || !it) return <View key={`e${slot}`} style={[styles.holdEmpty, { borderColor: colors.line }]} />;
              return (
                <DragTile
                  key={slot}
                  {...p}
                  item={it}
                  source="hold"
                  slot={slot}
                  size={HOLD_TILE}
                  label={false}
                  selected={selected?.source === 'hold' && selected.slot === slot}
                  highlight={p.hintIds?.has(id) ?? false}
                  onTap={() => p.onSlotTap('hold', slot)}
                  onInfo={() => p.onInfo(id)}
                  accessibilityLabel={`Held: ${cap(it.name)}`}
                  okCells={p.onOk?.[`hold:${slot}`] ?? NONE}
                  occupied={view.board.map((c) => c != null)}
                  holdRoom={false}
                />
              );
            })}
            <View style={[styles.holdTally, { borderLeftColor: colors.line }]}>
              <Icon d="M6 3h12v18l-6-4-6 4z" color={colors.muted} size={14} />
              <Text numberOfLines={1} style={[styles.tallyText, styles.shrink, { color: colors.muted }]}>{held === 0 ? 'Hold' : `${held} held`}</Text>
            </View>
          </Pressable>
        </Animated.View>
        </Spot>
      )}
      <Spot on={spot === 'recipes'} colors={colors} radius={8} style={styles.keep}>
      <Pressable
        onPress={() => (open ? close() : setOpen(true))}
        disabled={n === 0}
        accessibilityRole="button"
        accessibilityState={{ expanded: open, disabled: n === 0 }}
        accessibilityLabel={n === 0 ? 'No recipes ready with your current tiles' : `${n} recipe${n === 1 ? '' : 's'} ready with your current tiles. ${open ? 'Hide' : 'Show'} them`}
        style={({ pressed }) => [
          styles.iconBtn,
          { borderColor: colors.ink, backgroundColor: open ? colors.ink : pressed ? colors.soft : colors.surface },
        ]}>
        <Icon d={RECIPES_ICON} color={open ? colors.bg : colors.ink} />
        <Badge n={n} colors={colors} inverted={open} dim={n === 0} />
      </Pressable>
      </Spot>
      <Spot on={spot === 'helpers'} colors={colors} radius={8} style={styles.keep}>
      <Pressable
        onPress={onHelpers}
        disabled={helpersOff}
        accessibilityRole="button"
        accessibilityLabel={modeActive ? 'Cancel helper' : `Helpers, ${helpersLeft} left`}
        style={({ pressed }) => [
          styles.iconBtn,
          {
            borderColor: colors.ink,
            backgroundColor: modeActive ? colors.ink : pressed ? colors.soft : colors.surface,
            opacity: helpersOff ? 0.4 : 1,
          },
        ]}>
        {modeActive ? (
          <>
            <Icon d="M6 6l12 12M18 6 6 18" color={colors.bg} />
            <Text style={[styles.helpText, { color: colors.bg }]}>Cancel</Text>
          </>
        ) : (
          <>
            <Icon d="M3 9h18v11H3zM8 9V5h8v4M3 13h18M11 12v3h2v-3" color={colors.ink} />
            <Badge n={helpersLeft} colors={colors} />
          </>
        )}
      </Pressable>
      </Spot>
    </View>
  );
}

/** The three tiles to place (the web's `.cbtray`), in thumb reach. */
export function Tray({ width, ...p }: RackProps & { width: number }) {
  const { view, items, selected, colors } = p;
  const size = Math.max(0, Math.min(92, Math.floor((width - 2 * 14) / 3)));
  return (
    <View style={styles.tray} accessibilityLabel="Tray">
      {view.tray.map((id, slot) => {
        const it = id ? items.get(id) : undefined;
        if (!id || !it) {
          return <View key={`e${slot}`} style={[styles.trayEmpty, { width: size, height: size, borderColor: colors.line }]} />;
        }
        return (
          <DragTile
            key={slot}
            {...p}
            item={it}
            source="tray"
            slot={slot}
            size={size}
            label
            selected={selected?.source === 'tray' && selected.slot === slot}
            highlight={p.hintIds?.has(id) ?? false}
            onTap={() => p.onSlotTap('tray', slot)}
            onInfo={() => p.onInfo(id)}
            accessibilityLabel={`Tray ${slot + 1}: ${cap(it.name)}`}
            badge={it.tool ? 'tool' : undefined}
            okCells={p.onOk?.[`tray:${slot}`] ?? NONE}
            occupied={view.board.map((c) => c != null)}
            holdRoom={view.hold.some((h) => h == null)}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  spotFill: { flex: 1, minWidth: 0 },
  dragTile: {},
  verdict: {
    position: 'absolute',
    top: -10,
    right: -10,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: TileInk,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '2px 2px 0 rgba(17,20,23,0.3)',
    zIndex: 3,
  },
  verdictText: { fontFamily: Fonts.bold, fontSize: 12, lineHeight: 14, color: '#FFFFFF' },
  plate: { position: 'absolute', top: 0, left: 0, borderRadius: 3, backgroundColor: TileInk },
  tool: { position: 'absolute', top: -8, right: -8, borderRadius: 2, paddingHorizontal: 5, paddingVertical: 1 },
  toolText: { fontFamily: Fonts.mono, fontSize: 9, lineHeight: 12, letterSpacing: 0.5, textTransform: 'uppercase' },
  holdRow: { flexDirection: 'row', alignItems: 'stretch', gap: 6 },
  hold: { flex: 1, minWidth: 0, minHeight: HOLD_TILE + 10, borderWidth: 1.5, borderRadius: 4, overflow: 'hidden' },
  chipScroll: { flex: 1, minWidth: 0 },
  keep: { flexShrink: 0 },
  shrink: { flexShrink: 1, minWidth: 0 },
  holdSolid: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6 },
  holdInner: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 6 },
  holdEmpty: { width: HOLD_TILE, height: HOLD_TILE, borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 3 },
  holdTally: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 5, paddingLeft: 8, borderLeftWidth: 1.5, flexShrink: 1, minWidth: 0 },
  tallyText: { fontFamily: Fonts.mono, fontSize: 12, letterSpacing: 0.5, textTransform: 'uppercase' },
  chips: { gap: 5, alignItems: 'center', paddingVertical: 4, paddingRight: 6 },
  chipQ: { width: HOLD_TILE, height: HOLD_TILE, borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  chipQText: { fontFamily: Fonts.monoMedium, fontSize: 15 },
  iconBtn: { flex: 1, minWidth: 52, borderWidth: 1.5, borderRadius: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 8 },
  badge: { minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontFamily: Fonts.bold, fontSize: 11, lineHeight: 14 },
  helpText: { fontFamily: Fonts.bold, fontSize: 12 },
  tray: { flexDirection: 'row', justifyContent: 'center', gap: 14, paddingVertical: 4 },
  trayEmpty: { borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 3 },
});
