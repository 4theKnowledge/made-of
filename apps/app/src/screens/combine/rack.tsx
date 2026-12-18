import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector, ScrollView, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  measure,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
  withTiming,
  type AnimatedRef,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { Glow } from '@/components/glow';
import { Text } from '@/components/text';
import { Fonts, TileInk, type Palette } from '@/constants/theme';
import { haptic } from '@/lib/haptics';

import type { CatalogItem, CombineView, ReadyRecipe, TileSource } from './api';
import { cellAt, cellCentre, cellSize, type DragShared } from './drag';
import { DragName } from './drag-name';
import { cap } from './format';
import { Spot } from './spot';
import { fitSize, useTileLook } from './look';
import { TileFace } from './tile';
import type { Selected } from './use-combine-run';

/** A tile gliding home: critically damped (damping = 2√stiffness), so it
 *  settles without overshoot or wobble (T-0657; was damping 18, which
 *  bounced, and read as a balloon once hold tiles grew to board size). */
const SPRING = { damping: 33, stiffness: 260 };
/** Picking a tile up: a quick ease-out swell, no bounce (T-0657). */
const LIFT = { duration: 150, easing: Easing.out(Easing.cubic) };

/**
 * A tray or hold tile that can be tapped (select, then tap a square) or
 * dragged. The drag lives on the UI thread: the tile lifts under the finger
 * at once, the cell under it lights up, and on release over a cell it snaps
 * to that cell's centre before the move is sent, so placing feels instant
 * whatever the round trip. Released anywhere else, it springs home.
 */
/** The lift's scale: 1.12× a board cell at least (T-0650). */
function useLiftScale(lift: SharedValue<number>, grow: SharedValue<number>) {
  return useAnimatedStyle(() => ({ transform: [{ scale: 1 + (grow.get() * 1.12 - 1) * lift.get() }] }));
}
/** The name rides above the scaled tile, clear of the finger, while it moves. */
function useNameTag(lift: SharedValue<number>, grow: SharedValue<number>, tx: SharedValue<number>, ty: SharedValue<number>, size: number) {
  return useAnimatedStyle(() => {
    const s = 1 + (grow.get() * 1.12 - 1) * lift.get();
    return { bottom: (size * (1 + s)) / 2 + 8, opacity: lift.get() > 0.05 && (tx.get() !== 0 || ty.get() !== 0) ? Math.min(1, lift.get()) : 0 };
  });
}
/** The lifted tile's deeper shadow: an ink plate behind it. */
function usePlate(lift: SharedValue<number>) {
  return useAnimatedStyle(() => ({
    opacity: lift.get() * 0.9,
    transform: [{ translateX: 4 * lift.get() }, { translateY: 6 * lift.get() }],
  }));
}

/**
 * A hold tile being dragged out of the scrolling hold (T-0655). The
 * scroller clips what leaves it, so the lifted tile is drawn by
 * `HoldGhost`, a layer over the game area, from these values; the tile in
 * the row hides until it lands or springs home.
 */
export interface DragGhost {
  /** The layer the ghost is drawn in, for its coordinates. */
  layer: AnimatedRef<Animated.View>;
  /** 1 while the ghost carries a tile; the hold slot it carries. */
  active: SharedValue<number>;
  key: SharedValue<number>;
  /** The tile's start: in the layer (x0, y0) and on the page (px, py). */
  x0: SharedValue<number>;
  y0: SharedValue<number>;
  px: SharedValue<number>;
  py: SharedValue<number>;
  tx: SharedValue<number>;
  ty: SharedValue<number>;
  lift: SharedValue<number>;
  grow: SharedValue<number>;
  verdict: SharedValue<number>;
  vpop: SharedValue<number>;
  /** What the ghost draws (JS side). */
  show: (item: CatalogItem, size: number) => void;
}

export function useDragGhost(): { ghost: DragGhost; layer: AnimatedRef<Animated.View>; tile: { item: CatalogItem; size: number } | null } {
  const [tile, setTile] = useState<{ item: CatalogItem; size: number } | null>(null);
  const layer = useAnimatedRef<Animated.View>();
  const active = useSharedValue(0);
  const key = useSharedValue(-1);
  const x0 = useSharedValue(0);
  const y0 = useSharedValue(0);
  const px = useSharedValue(0);
  const py = useSharedValue(0);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const lift = useSharedValue(0);
  const grow = useSharedValue(1);
  const verdict = useSharedValue(0);
  const vpop = useSharedValue(1);
  const ghost = useMemo<DragGhost>(
    () => ({ layer, active, key, x0, y0, px, py, tx, ty, lift, grow, verdict, vpop, show: (item, size) => setTile({ item, size }) }),
    [layer, active, key, x0, y0, px, py, tx, ty, lift, grow, verdict, vpop],
  );
  return { ghost, layer, tile };
}

/** Draws the ghost: put it over the whole game area, last, so it's on top. */
export function HoldGhost({
  ghost,
  layer,
  tile,
  colors,
}: {
  ghost: DragGhost;
  /** `ghost.layer`, passed on its own so the layer can take it as its ref. */
  layer: AnimatedRef<Animated.View>;
  tile: { item: CatalogItem; size: number } | null;
  colors: Palette;
}) {
  const size = tile?.size ?? 0;
  const pos = useAnimatedStyle(() => ({
    opacity: ghost.active.get() === 1 ? 1 : 0,
    left: ghost.x0.get(),
    top: ghost.y0.get(),
    transform: [{ translateX: ghost.tx.get() }, { translateY: ghost.ty.get() }],
  }));
  const scaled = useLiftScale(ghost.lift, ghost.grow);
  const nameTag = useNameTag(ghost.lift, ghost.grow, ghost.tx, ghost.ty, size);
  const plate = usePlate(ghost.lift);
  return (
    <Animated.View ref={layer} pointerEvents="none" style={styles.ghostLayer}>
      {tile ? (
        <Animated.View style={[styles.ghost, { width: size, height: size }, pos]}>
          <Animated.View style={scaled}>
            <Animated.View style={[styles.plate, { width: size, height: size }, plate]} />
            <TileFace item={tile.item} size={size} label={false} fit />
          </Animated.View>
          <DragName name={tile.item.name} style={nameTag} verdict={ghost.verdict} pop={ghost.vpop} bad={colors.bad} />
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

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
  lock = false,
  onGrab,
  ghost,
  sideScroll = false,
}: {
  /** A hold tile (T-0655): the lifted tile is drawn by the ghost layer over
   *  the screen, since the hold's scroller clips its content. */
  ghost?: DragGhost;
  /** The hold is scrolling: the drag starts only on vertical movement, so
   *  sideways scrolls. */
  sideScroll?: boolean;
  onGrab?: (on: boolean) => void;
  /** The tutorial's lock (the web's .cblock): only the outlined tile is live. */
  lock?: boolean;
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
  // The tile's own drag values, drawn on the tile itself. With a ghost the
  // gesture drives the ghost's instead and the tile stays put, hidden.
  // The tile as drawn (T-0809): a Puzzle piece is smaller than its slot, so a lift grows it from that size to a square's.
  const fitted = fitSize(useTileLook(), size) || size;
  const ownTx = useSharedValue(0);
  const ownTy = useSharedValue(0);
  const ownLift = useSharedValue(0);
  /** Lifted, the tile grows to at least a board cell (a hold tile is
   *  smaller), measured when the drag starts (T-0650). */
  const ownGrow = useSharedValue(1);
  /** The web's drag ghost verdict (cbghost-v): 0 none, 1 ✓, 2 ✕. */
  const ownVerdict = useSharedValue(0);
  const ownVpop = useSharedValue(1);
  const tx = ghost ? ghost.tx : ownTx;
  const ty = ghost ? ghost.ty : ownTy;
  const lift = ghost ? ghost.lift : ownLift;
  const grow = ghost ? ghost.grow : ownGrow;
  const verdict = ghost ? ghost.verdict : ownVerdict;
  const vpop = ghost ? ghost.vpop : ownVpop;
  /** A drag just ended: swallow the press that may follow it. */
  const dragged = useRef(false);
  const { hover, boardRef, holdRef, n } = drag;

  // A different tile in this slot (or the same one back after a refused
  // move) starts at rest.
  useEffect(() => {
    ownTx.set(0);
    ownTy.set(0);
    ownLift.set(0);
  }, [item, ownTx, ownTy, ownLift]);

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
    if (onDrop(s, sl, cell)) {
      // Landed: the board draws it now, so the ghost goes at once.
      if (ghost) {
        ghost.active.set(0);
        ghost.lift.set(0);
        ghost.tx.set(0);
        ghost.ty.set(0);
      }
      return;
    }
    goHome();
  };
  /** Spring back to the slot; a ghost hands back to the tile when it lands. */
  const goHome = () => {
    tx.set(withSpring(0, SPRING));
    ty.set(withSpring(0, SPRING));
    lift.set(
      withSpring(0, SPRING, (done) => {
        if (done && ghost) ghost.active.set(0);
      }),
    );
  };

  const tick = () => haptic('over');
  const grab = (on: boolean) => {
    // The ghost draws this tile from touch-down, so it's ready the moment
    // the drag starts and the tile in the row hides.
    if (on) ghost?.show(item, size);
    onGrab?.(on);
  };
  const pan = usePanGesture({
    enabled: canDrag,
    // A scrolling hold: up or down starts a drag, sideways scrolls (T-0655).
    minDistance: sideScroll ? undefined : 6,
    activeOffsetY: sideScroll ? [-8, 8] : undefined,
    failOffsetX: sideScroll ? [-12, 12] : undefined,
    onBegin: () => {
      'worklet';
      scheduleOnRN(grab, true);
    },
    onFinalize: () => {
      'worklet';
      scheduleOnRN(grab, false);
    },
    onActivate: () => {
      'worklet';
      const b = measure(boardRef);
      grow.set(b && size > 0 ? Math.max(1, cellSize(b.width, n) / fitted) : 1);
      if (ghost) {
        // Where the tile sits, in the ghost layer's coordinates.
        const me = measure(ref);
        const layer = measure(ghost.layer);
        if (me && layer) {
          ghost.x0.set(me.pageX - layer.pageX);
          ghost.y0.set(me.pageY - layer.pageY);
          ghost.px.set(me.pageX);
          ghost.py.set(me.pageY);
        }
        ghost.key.set(slot);
        ghost.active.set(1);
      }
      lift.set(withTiming(1, LIFT));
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
      // -3: dragging over nothing (Hold lights up as a target during any drag).
      const next = over === -1 ? -3 : over;
      // A tick each time the tile crosses onto a new square or the hold (T-0660).
      if (next !== -3 && next !== hover.get()) scheduleOnRN(tick);
      hover.set(next);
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
        // Snap onto the cell, then hand the move to JS. A ghost's tile
        // never moved, so its start is where it was picked up.
        const c = cellCentre(target, b.pageX, b.pageY, b.width, n);
        const x0 = ghost ? ghost.px.get() : me.pageX - tx.get();
        const y0 = ghost ? ghost.py.get() : me.pageY - ty.get();
        const dx = c.x - (x0 + me.width / 2);
        const dy = c.y - (y0 + me.height / 2);
        const d = reduceMotion ? 0 : 90;
        ty.set(withTiming(dy, { duration: d }));
        tx.set(
          withTiming(dx, { duration: d }, (done) => {
            if (done) scheduleOnRN(dropped, source, slot, target);
          }),
        );
        return;
      }
      if (target === -2 && holdRoom) scheduleOnRN(onHoldDrop, slot);
      else scheduleOnRN(onRelease);
      tx.set(withSpring(0, SPRING));
      ty.set(withSpring(0, SPRING));
      lift.set(
        withSpring(0, SPRING, (done) => {
          if (done && ghost) ghost.active.set(0);
        }),
      );
    },
  });

  const style = useAnimatedStyle(() => ({
    zIndex: ownLift.get() > 0.01 ? 100 : 0,
    opacity: ghost && ghost.active.get() === 1 && ghost.key.get() === slot ? 0 : 1,
    transform: [{ translateX: ownTx.get() }, { translateY: ownTy.get() }],
  }));
  const scaled = useLiftScale(ownLift, ownGrow);
  const nameTag = useNameTag(ownLift, ownGrow, ownTx, ownTy, size);
  const plate = usePlate(ownLift);

  const locked = lock && !highlight;
  const guide = lock && highlight && !selected;
  // A picked-up tile (and the tutorial's guided one) glows (T-0649): no
  // ring thickens, so nothing shifts; Reduce Motion holds the glow still.
  const pulse = selected || guide;

  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        ref={ref}
        pointerEvents={locked ? 'none' : 'auto'}
        style={[styles.dragTile, style, locked && styles.locked]}
        testID={`combine-${source}-${slot}`}>
        <Animated.View style={scaled}>
        {pulse ? (
          <Glow color={colors.accent} radius={5} ring={selected ? 3 : 2} style={[styles.guideRing, selected && styles.selRing]} />
        ) : null}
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
            // Puzzle (T-0806): neighbouring slots alternate. The piece fits its slot, knobs and all (T-0809).
            piece={slot}
            fit
            style={[
              selected && { boxShadow: `3px 5px 0 ${TileInk}`, transform: [{ translateY: -3 }] },
              highlight && !selected && !lock && { boxShadow: `0 0 0 2.5px ${colors.accent}, 2px 2px 0 ${TileInk}` },
            ]}>
            {badge ? (
              <View style={[styles.tool, { backgroundColor: colors.ink }]}>
                <Text style={[styles.toolText, { color: colors.bg }]}>{badge}</Text>
              </View>
            ) : null}
          </TileFace>
        </Pressable>
        </Animated.View>
        <DragName name={item.name} style={nameTag} verdict={ownVerdict} pop={ownVpop} bad={colors.bad} />
      </Animated.View>
    </GestureDetector>
  );
}

interface RackProps {
  /** The hold's ghost layer (T-0655); only hold tiles in a scrolling row use it. */
  holdGhost?: DragGhost;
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
  /** The tutorial step outlines tiles: the rest are dimmed and locked. */
  lock?: boolean;
  /** A finger is on a tile (true) or let go (false): the screen stops scrolling meanwhile. */
  onGrab?: (on: boolean) => void;
}

/** The hold tray's largest tile: the old history strip's 30pt. */
/** Fills the hold's 37pt row with 1.5pt to spare each side (T-0653; was 30). */
const HOLD_TILE = 34;
/** The web's hold icon (a bookmark). */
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

/** The web's history clock (the old history strip's icon). */
const HISTORY_ICON = 'M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 7v5l3 2';

/**
 * The row under the board (T-0596, revising D23): History, Recipes and
 * Helpers as three equal buttons, the mission buttons' height. History
 * shows how many things the run has had and opens the History sheet (just
 * looking; pulling is a helper). Recipes opens the recipe list as a sheet.
 */
export function ActionRow({
  view,
  colors,
  helpersLeft,
  modeActive,
  onHistory,
  onHelpers,
  onRecipes,
  ready,
  spot = null,
}: {
  view: CombineView;
  colors: Palette;
  /** The tutorial's spotlight: history, recipes or helpers. */
  spot?: string | null;
  helpersLeft: number;
  modeActive: boolean;
  onHistory: () => void;
  onHelpers: () => void;
  onRecipes: () => void;
  ready: ReadyRecipe[];
}) {
  // What the Recipes sheet lists: recipes whose result isn't made yet (T-0597, T-0838).
  const n = ready.filter((r) => !r.out).length;
  const had = view.history.length;
  const helpersOff = view.over || (!modeActive && helpersLeft === 0);
  return (
    <View style={styles.holdRow}>
      {/* 'shelf' is the old server's name for the history spotlight. */}
      <Spot on={spot === 'history' || spot === 'shelf'} colors={colors} radius={8} style={styles.third}>
        <Pressable
          onPress={onHistory}
          accessibilityRole="button"
          accessibilityLabel={`History: ${had} item${had === 1 ? '' : 's'}, ${view.found.length} made. Open your history`}
          style={({ pressed }) => [styles.sideBtn, styles.sideInner, { borderColor: colors.ink, backgroundColor: pressed ? colors.soft : colors.surface }]}>
          <Icon d={HISTORY_ICON} color={colors.ink} size={14} />
          <Text numberOfLines={1} style={[styles.btnLabel, { color: colors.ink }]}>
            History
          </Text>
          <Badge n={had} colors={colors} dim={had === 0} />
        </Pressable>
      </Spot>
      <Spot on={spot === 'recipes'} colors={colors} radius={8} style={styles.third}>
        <Pressable
          onPress={onRecipes}
          accessibilityRole="button"
          accessibilityLabel={n === 0 ? 'Nothing new to find with your current tiles' : `${n} new recipe${n === 1 ? '' : 's'} to find with your current tiles. Show them`}
          style={({ pressed }) => [styles.sideBtn, styles.sideInner, { borderColor: colors.ink, backgroundColor: pressed ? colors.soft : colors.surface }]}>
          <Icon d={RECIPES_ICON} color={colors.ink} size={14} />
          <Text numberOfLines={1} style={[styles.btnLabel, { color: colors.ink }]}>
            Recipes
          </Text>
          <Badge n={n} colors={colors} dim={n === 0} />
        </Pressable>
      </Spot>
      <Spot on={spot === 'helpers'} colors={colors} radius={8} style={styles.third}>
        <Pressable
          onPress={onHelpers}
          disabled={helpersOff}
          accessibilityRole="button"
          accessibilityLabel={modeActive ? 'Cancel helper' : `Helpers, ${helpersLeft} left`}
          style={({ pressed }) => [
            styles.sideBtn,
            styles.sideInner,
            {
              borderColor: colors.ink,
              backgroundColor: modeActive ? colors.ink : pressed ? colors.soft : colors.surface,
              opacity: helpersOff ? 0.4 : 1,
            },
          ]}>
          {modeActive ? (
            <>
              <Icon d="M6 6l12 12M18 6 6 18" color={colors.bg} size={14} />
              <Text numberOfLines={1} style={[styles.btnLabel, { color: colors.bg }]}>Cancel</Text>
            </>
          ) : (
            <>
              <Icon d="M3 9h18v11H3zM8 9V5h8v4M3 13h18M11 12v3h2v-3" color={colors.ink} size={14} />
              <Text numberOfLines={1} style={[styles.btnLabel, { color: colors.ink }]}>
                Helpers
              </Text>
              <Badge n={helpersLeft} colors={colors} />
            </>
          )}
        </Pressable>
      </Spot>
    </View>
  );
}

/** Hold tray padding and gap (pt): with the 1.5 border, 16 slots fit one row at 375. */
const HOLD_PAD = 6;
const HOLD_GAP = 4;
/** The scroller reaches this far past the row, so a held tile's glow and
 *  shadow aren't clipped (the tray's own border is inside it). */
const HOLD_BLEED = 8;

/**
 * The hold tray (T-0596): the old history strip's bordered box, under the
 * board beside the tray. Held tiles drag onto the board, or tap one then a
 * square, like tray tiles; a tray tile dragged here (or selected, then the
 * tray tapped) is held. Every space shows as a full-size slot, dashed
 * while empty (T-0656), and the row pages sideways when they don't fit
 * (T-0655), with a thin scroll bar in the gap under the tray.
 */
export function HoldTray({
  holdRef,
  onHoldTap,
  spot = null,
  ...p
}: RackProps & {
  holdRef: DragShared['holdRef'];
  /** A tray tile is selected and the tray was tapped: hold it. */
  onHoldTap: () => void;
  spot?: string | null;
}) {
  const { view, items, selected, colors, drag } = p;
  const [w, setW] = useState(0);
  const capacity = view.hold.length;
  const held = view.hold.filter((h) => h != null).length;
  const full = held >= capacity;
  const inner = Math.max(0, w - 2 * HOLD_PAD - 3);
  // Every space is a full-size slot (T-0656). Pages (T-0655): as many
  // whole slots as fit, the next page's first peeking in at the edge. A
  // swipe turns one page and snaps, with a tick; a thin bar under the tray
  // says where you are.
  const size = HOLD_TILE;
  const slots = capacity;
  const step = size + HOLD_GAP;
  const view0 = inner;
  const perPage = Math.max(1, Math.floor((view0 + HOLD_GAP - 12) / step));
  const pageW = perPage * step;
  const pages = w > 0 ? Math.max(1, Math.ceil(slots / perPage)) : 1;
  const scrolls = pages > 1;
  const [page, setPage] = useState(0);
  // The scroll bar follows the finger: offset, and the content's width.
  const offset = useSharedValue(0);
  const contentW = (pages - 1) * pageW + view0 + HOLD_PAD;
  const viewW = view0 + HOLD_PAD;
  const bar = useAnimatedStyle(() => {
    const share = Math.min(1, viewW / Math.max(1, contentW));
    return {
      width: `${share * 100}%`,
      left: `${Math.max(0, Math.min(1 - share, offset.get() / Math.max(1, contentW)) * 100)}%`,
    };
  });
  const turned = (x: number) => {
    offset.set(x);
    const at = Math.max(0, Math.min(pages - 1, Math.round(x / pageW)));
    if (at === page) return;
    setPage(at);
    haptic('page');
  };
  // A newly held tile brings its page into view.
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const before = useRef(view.hold);
  useEffect(() => {
    const prev = before.current;
    before.current = view.hold;
    if (!scrolls) return;
    const at = view.hold.findIndex((id, i) => id != null && prev[i] == null);
    if (at < 0) return;
    scroller.current?.scrollTo({ x: Math.floor(at / perPage) * pageW, animated: true });
  }, [view.hold, scrolls, perPage, pageW]);
  const tapReady = selected?.source === 'tray' && view.tray[selected.slot] != null && !full;
  // A drop goes into the first free space (T-0666): while a tile is over the
  // hold, the hold turns to that space's page and the space lights up.
  const freeAt = view.hold.findIndex((h) => h == null);
  const showFree = () => {
    if (!scrolls || freeAt < 0) return;
    scroller.current?.scrollTo({ x: Math.floor(freeAt / perPage) * pageW, animated: true });
  };
  // Not for a hold tile dragged back over the hold: it isn't held again.
  const fromHold = p.holdGhost?.active;
  useAnimatedReaction(
    () => drag.hover.get() === -2 && (fromHold ? fromHold.get() === 0 : true),
    (on, was) => {
      if (on && !was) scheduleOnRN(showFree);
    },
  );
  const landing = useAnimatedStyle(() => ({
    opacity: withTiming(drag.hover.get() === -2 && (fromHold ? fromHold.get() === 0 : true) ? 1 : 0, { duration: 120 }),
  }));
  // -1 idle; any other value means a tile is being dragged (-2: over the hold).
  const zone = useAnimatedStyle(() => {
    const h = drag.hover.get();
    const dragging = h !== -1;
    return {
      borderColor: dragging ? (full ? colors.bad : colors.accent) : tapReady ? colors.accent : colors.line,
      backgroundColor: h === -2 ? (full ? `${colors.bad}22` : colors.soft) : held === 0 ? colors.soft : 'transparent',
    };
  });
  const noRoom = useAnimatedStyle(() => ({ opacity: full && drag.hover.get() !== -1 ? 1 : 0 }));
  // A tile dragged over the tray: it glows (T-0649) rather than thickening its border.
  const over = useDerivedValue<number>(() => withTiming(drag.hover.get() === -2 ? 1 : 0, { duration: 140 }));
  const occupied = view.board.map((c) => c != null);
  return (
    <Spot on={spot === 'hold'} colors={colors} radius={6}>
      <Animated.View ref={holdRef} onLayout={(e) => setW(e.nativeEvent.layout.width)} style={[styles.holdTray, zone]}>
        <Glow color={full ? colors.bad : colors.accent} radius={4} breathe={false} level={over} />
        {/* Behind the slots: a tap on the tray (not a tile) holds the selected
            tray tile. A sibling, not a wrapper, so tiles never nest in it. */}
        <Pressable
          onPress={tapReady ? onHoldTap : undefined}
          accessibilityRole="button"
          accessibilityLabel={`Hold, ${held} of ${capacity} held. ${tapReady ? 'Tap to keep the selected tile here' : 'Drag a tile here to keep it for later'}`}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.holdSlots} pointerEvents="box-none">
          <ScrollView
            ref={scroller}
            horizontal
            scrollEnabled={scrolls}
            showsHorizontalScrollIndicator={false}
            snapToInterval={scrolls ? pageW : undefined}
            snapToAlignment="start"
            decelerationRate="fast"
            disableIntervalMomentum
            scrollEventThrottle={16}
            onScroll={scrolls ? (e) => turned(e.nativeEvent.contentOffset.x) : undefined}
            style={styles.holdScroll}
            // The last page can reach the start too.
            contentContainerStyle={[styles.holdScrollRow, scrolls && { minWidth: contentW }]}>
          {view.hold.map((id, slot) => {
            const it = id ? items.get(id) : undefined;
            if (!id || !it) {
              // An empty space: tapping it holds a selected tray tile, as the tray does.
              return (
                <Pressable
                  key={`e${slot}`}
                  onPress={tapReady ? onHoldTap : undefined}
                  accessible={false}
                  style={[styles.holdEmpty, { width: size, height: size, borderColor: colors.line }]}>
                  {slot === freeAt ? (
                    // Where a dropped tile lands (T-0666): ringed and tinted, as the board's hovered square.
                    <Animated.View
                      pointerEvents="none"
                      style={[styles.holdLanding, { borderColor: colors.accent, backgroundColor: `${colors.accent}2E` }, landing]}
                    />
                  ) : null}
                </Pressable>
              );
            }
            const sel = selected?.source === 'hold' && selected.slot === slot;
            return (
              <DragTile
                key={slot}
                {...p}
                item={it}
                source="hold"
                slot={slot}
                size={size}
                label={false}
                selected={sel}
                highlight={p.hintIds?.has(id) ?? false}
                onTap={() => p.onSlotTap('hold', slot)}
                onInfo={() => p.onInfo(id)}
                accessibilityLabel={`Held: ${cap(it.name)}${sel ? ', selected' : ''}`}
                okCells={p.onOk?.[`hold:${slot}`] ?? NONE}
                occupied={occupied}
                holdRoom={false}
                lock={p.lock}
                ghost={p.holdGhost}
                sideScroll={scrolls}
              />
            );
          })}
          </ScrollView>
        </View>
        {scrolls ? (
          // The carousel bar, in the gap under the tray: nothing moves for it.
          <View pointerEvents="none" style={[styles.barTrack, { backgroundColor: colors.line }]}>
            <Animated.View style={[styles.barThumb, { backgroundColor: colors.muted }, bar]} />
          </View>
        ) : null}
        <Animated.View pointerEvents="none" style={[styles.verdict, styles.btnVerdict, { backgroundColor: colors.bad }, noRoom]}>
          <Text style={styles.verdictText}>✕</Text>
        </Animated.View>
      </Animated.View>
    </Spot>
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
            lock={p.lock}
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
  locked: { opacity: 0.35 },
  selRing: { top: -7, left: -5, right: -5, bottom: -1 },
  guideRing: { top: -2, left: -2, right: -2, bottom: -2, zIndex: 2 },
  verdictText: { fontFamily: Fonts.bold, fontSize: 12, lineHeight: 14, color: '#FFFFFF' },
  plate: { position: 'absolute', top: 0, left: 0, borderRadius: 3, backgroundColor: TileInk },
  ghostLayer: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 200, elevation: 200 },
  ghost: { position: 'absolute' },
  tool: { position: 'absolute', top: -8, right: -8, borderRadius: 2, paddingHorizontal: 5, paddingVertical: 1 },
  toolText: { fontFamily: Fonts.mono, fontSize: 9, lineHeight: 12, letterSpacing: 0.5, textTransform: 'uppercase' },
  holdRow: { flexDirection: 'row', alignItems: 'stretch', gap: 6 },
  third: { flex: 1, minWidth: 0 },
  // The mission buttons' measure: 40pt tall, 1.5 ink border, radius 5.
  sideBtn: { height: 40, borderWidth: 1.5, borderRadius: 5, overflow: 'visible' },
  btnLabel: { fontFamily: Fonts.bold, fontSize: 12, flexShrink: 1 },
  sideInner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 4 },
  btnVerdict: { top: -9, right: -9 },
  // The old history strip's box (T-0596): 1.5 border, radius 4, 40pt tall.
  holdTray: { minHeight: 40, paddingHorizontal: HOLD_PAD, borderWidth: 1.5, borderRadius: 4, justifyContent: 'center' },
  holdSlots: { flexDirection: 'row', alignItems: 'center', gap: HOLD_GAP, minHeight: 37, paddingVertical: 1.5 },
  holdEmpty: { borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 3 },
  // Bleeds past the row (and over the tray's side padding) so nothing on a
  // visible tile is clipped; the content pads it back.
  holdScroll: { flexGrow: 0, flexShrink: 1, marginVertical: -HOLD_BLEED, marginLeft: -HOLD_PAD },
  holdScrollRow: { flexDirection: 'row', alignItems: 'center', gap: HOLD_GAP, paddingVertical: HOLD_BLEED, paddingLeft: HOLD_PAD, paddingRight: 4 },
  recipeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8, borderWidth: 1.5, borderRadius: 8, alignSelf: 'stretch' },
  recipeParts: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 },
  recipePart: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  recipeOp: { fontFamily: Fonts.monoMedium, fontSize: 14 },
  // 2pt, centred under the tray in the 8pt gap below it (T-0656).
  holdLanding: { position: 'absolute', top: -1.5, left: -1.5, right: -1.5, bottom: -1.5, borderWidth: 2, borderRadius: 4 },
  barTrack: { position: 'absolute', left: '30%', right: '30%', bottom: -6.5, height: 2, borderRadius: 1, overflow: 'hidden' },
  barThumb: { position: 'absolute', top: 0, bottom: 0, borderRadius: 1 },
  chipQ: { width: HOLD_TILE, height: HOLD_TILE, borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  chipQText: { fontFamily: Fonts.monoMedium, fontSize: 15 },
  badge: { minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontFamily: Fonts.bold, fontSize: 11, lineHeight: 14 },
  tray: { flexDirection: 'row', justifyContent: 'center', gap: 14, paddingVertical: 4 },
  trayEmpty: { borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 3 },
});
