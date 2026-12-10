import { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  measure,
  useAnimatedRef,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Text } from '@/components/text';
import { Fonts, TileInk, type Palette } from '@/constants/theme';
import { haptic } from '@/lib/haptics';

import type { CatalogItem, CombineView, TileSource } from './api';
import { cellAt, cellCentre, type DragShared } from './drag';
import { cap } from './format';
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
}: {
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
    },
    onDeactivate: () => {
      'worklet';
      const target = hover.get();
      hover.set(-1);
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
              <View style={[styles.tool, { backgroundColor: colors.surface, borderColor: TileInk }]}>
                <Text style={styles.toolText}>{badge}</Text>
              </View>
            ) : null}
          </TileFace>
        </Pressable>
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
}

/** The hold zone, then the Helpers button (the web's `.cbholdrow`). */
export function HoldRow({
  holdRef,
  helpersLeft,
  modeActive,
  onHelpers,
  onHoldTap,
  ...p
}: RackProps & { holdRef: DragShared['holdRef']; helpersLeft: number; modeActive: boolean; onHelpers: () => void; onHoldTap: () => void }) {
  const { view, items, selected, colors, drag } = p;
  const held = view.hold.filter((h) => h != null).length;
  const hasRoom = held < view.hold.length;
  const tapReady = selected?.source === 'tray' && hasRoom;
  const zone = useAnimatedStyle(() => ({
    borderColor: drag.hover.get() === -2 ? colors.accent : tapReady ? colors.accent : colors.line,
    backgroundColor: drag.hover.get() === -2 ? colors.soft : 'transparent',
  }));
  return (
    <View style={styles.holdRow}>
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
                size={40}
                label={false}
                selected={selected?.source === 'hold' && selected.slot === slot}
                highlight={p.hintIds?.has(id) ?? false}
                onTap={() => p.onSlotTap('hold', slot)}
                onInfo={() => p.onInfo(id)}
                accessibilityLabel={`Held: ${cap(it.name)}`}
              />
            );
          })}
          <Text variant="mono" style={styles.holdTally}>
            {held === 0 ? 'Hold' : `${held} held`}
          </Text>
        </Pressable>
      </Animated.View>
      <Pressable
        onPress={onHelpers}
        disabled={view.over || (!modeActive && helpersLeft === 0)}
        accessibilityRole="button"
        accessibilityLabel={modeActive ? 'Cancel helper' : `Helpers, ${helpersLeft} left`}
        style={({ pressed }) => [
          styles.helpBtn,
          {
            borderColor: colors.ink,
            backgroundColor: modeActive ? colors.ink : pressed ? colors.soft : colors.surface,
            opacity: view.over || (!modeActive && helpersLeft === 0) ? 0.4 : 1,
          },
        ]}>
        <Text style={[styles.helpText, { color: modeActive ? colors.bg : colors.ink }]}>{modeActive ? 'Cancel' : 'Helpers'}</Text>
        {!modeActive ? <Text style={[styles.helpCount, { color: colors.ink }]}>{helpersLeft}</Text> : null}
      </Pressable>
    </View>
  );
}

/** The three tiles to place (the web's `.cbtray`), in thumb reach. */
export function Tray({ width, ...p }: RackProps & { width: number }) {
  const { view, items, selected, colors } = p;
  const size = Math.min(92, Math.floor((width - 2 * 14) / 3));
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
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  dragTile: {},
  plate: { position: 'absolute', top: 0, left: 0, borderRadius: 3, backgroundColor: TileInk },
  tool: {
    position: 'absolute',
    bottom: -7,
    alignSelf: 'center',
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 4,
  },
  toolText: { fontFamily: Fonts.mono, fontSize: 9, lineHeight: 12, color: TileInk },
  holdRow: { flexDirection: 'row', alignItems: 'stretch', gap: 6 },
  hold: { flex: 1, minHeight: 52, borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 6 },
  holdInner: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 6 },
  holdEmpty: { width: 40, height: 40, borderWidth: 1, borderStyle: 'dashed', borderRadius: 3 },
  holdTally: { marginLeft: 'auto', fontSize: 11 },
  helpBtn: {
    minWidth: 92,
    minHeight: 52,
    borderWidth: 1.5,
    borderRadius: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  helpText: { fontFamily: Fonts.bold, fontSize: 14 },
  helpCount: { fontFamily: Fonts.monoMedium, fontSize: 14 },
  tray: { flexDirection: 'row', justifyContent: 'center', gap: 14, paddingVertical: 4 },
  trayEmpty: { borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 3 },
});
