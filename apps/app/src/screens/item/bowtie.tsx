import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  interpolate,
  useAnimatedProps,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { ItemTile } from '@/components/item-tile';
import { Text } from '@/components/text';
import { Fonts, TierFill, TierName, TileInk } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { ExploreEdge, ExploreView, LinkType } from '@/lib/api';
import { haptic } from '@/lib/haptics';
import { formatFirstAppeared, kindLabel, REL, RORDER, type Confidence } from '@/lib/taxonomy';
import { useConfidenceColour } from '@/screens/item/evidence-sheet';

const AnimatedPath = Animated.createAnimatedComponent(Path);

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const TIER_ORDER = ['F', 'N', 'M', 'C', 'P', 'S'];
/** The web phone grid: minmax(0,1fr) minmax(0,1.32fr) minmax(0,1fr), 20px apart. */
const SIDE_FLEX = 1;
const MID_FLEX = 1.32;
const COL_GAP = 20;
/** Room inside each column's scroll for the evidence dot that overhangs a chip's outer top corner. */
const DOT_ROOM = 7;
/** How far past a column's edge a wire takes to fade out, and the height of the edge fades. */
const WIRE_FADE = 28;
const EDGE_FADE = 22;

type Side = 'up' | 'down';
type HostView = ComponentRef<typeof View>;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** A chip as the wires see it: its box inside its column's scroll content. */
interface ChipBox extends Box {
  side: Side;
  type: LinkType;
  weak: boolean;
  order: number;
}
interface Layout {
  focus: Box;
  /** Each column's scroll viewport, in stage coordinates. */
  ports: Record<Side, Box>;
  chips: ChipBox[];
  w: number;
  h: number;
}

/**
 * The tallest a side column gets before it scrolls: about half the screen,
 * so the focus card and six or seven chips show on a 390x844 phone and
 * five or so on a 375x667 one, with the page still reachable around it.
 */
const columnHeight = (screenH: number) => Math.round(Math.min(460, Math.max(320, screenH * 0.52)));

/**
 * The web's bowtie (src/components/bowtie/Bowtie.tsx) at its phone size
 * (globals.css `max-width: 600px`): what it takes on the left (the recipe
 * switch, then a group per link type), the focus card in the middle, what
 * it leads to on the right, and wires from each chip to the card.
 *
 * Unlike the web, each side column shows every chip and scrolls on its own
 * once it's taller than `columnHeight` (no "+N more"). The wires follow
 * their chips as a column scrolls, on the UI thread, and fade out past the
 * column's edges; the edges fade when there's more to scroll. Chips are
 * small tiles, picture over name; tap one to open it, long-press for the
 * web's hover tip (a sheet here, D21), and tap its dot for the evidence.
 */
export function Bowtie({
  v,
  onOpen,
  onTip,
  onEvidence,
}: {
  v: ExploreView;
  onOpen: (edge: ExploreEdge) => void;
  onTip: (edge: ExploreEdge, dir: Side) => void;
  onEvidence: (edge: ExploreEdge, dir: Side) => void;
}) {
  const c = useTheme();
  const maxH = columnHeight(useWindowDimensions().height);
  // Recipe-scoped links belong to one recipe; item-level ones (recipeId
  // null) always show. The first recipe is picked to start, as on the web.
  const recipes = [...v.recipes].sort((a, b) => a.position - b.position);
  const [picked, setPicked] = useState<string | null>(null);
  const recipeId = picked ?? recipes[0]?.id ?? null;
  const up = recipes.length <= 1 ? v.up : v.up.filter((e) => e.recipeId == null || e.recipeId === recipeId);

  /* ---------- Scroll state, read on the UI thread by the wires and fades. ---------- */

  const upScroll = useSharedValue(0);
  const downScroll = useSharedValue(0);
  const upMax = useSharedValue(0);
  const downMax = useSharedValue(0);
  const onUpScroll = useAnimatedScrollHandler((e) => {
    upScroll.set(e.contentOffset.y);
    upMax.set(Math.max(0, e.contentSize.height - e.layoutMeasurement.height));
  });
  const onDownScroll = useAnimatedScrollHandler((e) => {
    downScroll.set(e.contentOffset.y);
    downMax.set(Math.max(0, e.contentSize.height - e.layoutMeasurement.height));
  });
  const upListRef = useRef<Animated.ScrollView>(null);
  // A new recipe starts its column at the top.
  useEffect(() => {
    upListRef.current?.scrollTo({ y: 0, animated: false });
    upScroll.set(0);
  }, [recipeId, upScroll]);

  /* ---------- Measuring: chips against their column's content, columns against the stage. ---------- */

  const stageRef = useRef<HostView>(null);
  const focusRef = useRef<HostView>(null);
  const portRefs = useRef<Record<Side, HostView | null>>({ up: null, down: null });
  const contentRefs = useRef<Record<Side, HostView | null>>({ up: null, down: null });
  const chipRefs = useRef(new Map<string, { view: HostView; side: Side; type: LinkType; weak: boolean; order: number }>());
  const contentH = useRef<Record<Side, number>>({ up: 0, down: 0 });
  const frame = useRef<number | null>(null);
  const [layout, setLayout] = useState<Layout | null>(null);

  const measure = useCallback(() => {
    frame.current = null;
    const stage = stageRef.current;
    const focus = focusRef.current;
    if (!stage || !focus) return;
    const box = (view: HostView | null, against: HostView | null) =>
      new Promise<Box | null>((resolve) => {
        if (!view || !against) return resolve(null);
        try {
          view.measureLayout(against, (x, y, w, h) => resolve({ x, y, w, h }), () => resolve(null));
        } catch {
          resolve(null);
        }
      });
    const entries = [...chipRefs.current.values()];
    void Promise.all([
      box(stage, stage),
      box(focus, stage),
      box(portRefs.current.up, stage),
      box(portRefs.current.down, stage),
      ...entries.map((e) => box(e.view, contentRefs.current[e.side])),
    ]).then(([s, f, pu, pd, ...boxes]) => {
      if (!s || !f) return;
      const empty = { x: 0, y: 0, w: 0, h: 0 };
      const chips: ChipBox[] = [];
      boxes.forEach((b, i) => {
        if (b) chips.push({ ...b, side: entries[i].side, type: entries[i].type, weak: entries[i].weak, order: entries[i].order });
      });
      chips.sort((a, b) => a.order - b.order);
      const ports = { up: pu ?? empty, down: pd ?? empty };
      upMax.set(Math.max(0, contentH.current.up - ports.up.h));
      downMax.set(Math.max(0, contentH.current.down - ports.down.h));
      setLayout({ focus: f, ports, chips, w: s.w, h: s.h });
    });
  }, [upMax, downMax]);
  const remeasure = useCallback(() => {
    if (frame.current == null) frame.current = requestAnimationFrame(measure);
  }, [measure]);
  useEffect(
    () => () => {
      if (frame.current != null) cancelAnimationFrame(frame.current);
    },
    [],
  );
  useEffect(() => {
    remeasure();
  }, [remeasure, recipeId]);

  const register = useCallback(
    (key: string, meta: { side: Side; type: LinkType; weak: boolean; order: number }) => (view: HostView | null) => {
      if (view) chipRefs.current.set(key, { view, ...meta });
      else chipRefs.current.delete(key);
    },
    [],
  );

  const column = (edges: ExploreEdge[], side: Side, empty: string) => {
    const groups = groupByType(edges);
    if (groups.length === 0) {
      return <Text style={[styles.empty, { color: c.muted, textAlign: side === 'up' ? 'right' : 'left' }]}>{empty}</Text>;
    }
    let order = 0;
    return groups.map(([type, list]) => (
      <View key={type} style={styles.group}>
        <Text style={[styles.glabel, { color: c.muted, textAlign: side === 'up' ? 'right' : 'left' }]} accessibilityRole="header">
          {REL[type][side]}
        </Text>
        {list.map((e) => {
          const weak = e.confidence === 'debated' || e.confidence === 'hypothesis';
          return (
            <Chip
              key={e.linkCode}
              edge={e}
              side={side}
              chipRef={register(`${side}:${e.linkCode}`, { side, type, weak, order: order++ })}
              onLayout={remeasure}
              onPress={() => onOpen(e)}
              onLongPress={() => {
                haptic('hint');
                onTip(e, side);
              }}
              onEvidence={() => onEvidence(e, side)}
            />
          );
        })}
      </View>
    ));
  };

  const list = (side: Side, children: React.ReactNode) => {
    const scroll = side === 'up' ? upScroll : downScroll;
    const max = side === 'up' ? upMax : downMax;
    return (
      <View
        ref={(r) => {
          portRefs.current[side] = r;
        }}
        style={styles.port}
        onLayout={remeasure}>
        <Animated.ScrollView
          ref={side === 'up' ? upListRef : undefined}
          onScroll={side === 'up' ? onUpScroll : onDownScroll}
          scrollEventThrottle={16}
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
          overScrollMode="never"
          onContentSizeChange={(_, h) => {
            contentH.current[side] = h;
            remeasure();
          }}
          testID={`bowtie-col-${side}`}>
          <View
            ref={(r) => {
              contentRefs.current[side] = r;
            }}
            style={[styles.colContent, side === 'up' ? { paddingLeft: DOT_ROOM } : { paddingRight: DOT_ROOM }]}>
            {children}
          </View>
        </Animated.ScrollView>
        <EdgeFade scroll={scroll} max={max} bg={c.bg} edge="top" />
        <EdgeFade scroll={scroll} max={max} bg={c.bg} edge="bottom" />
      </View>
    );
  };

  return (
    <View>
      <View style={styles.stagehead}>
        <Text style={[styles.headText, { color: c.muted }]} accessibilityRole="header">
          ← What it takes
        </Text>
        <Text style={[styles.headText, { color: c.muted, textAlign: 'right' }]} accessibilityRole="header">
          What it leads to →
        </Text>
      </View>

      <View ref={stageRef} style={styles.stage} onLayout={remeasure} testID="bowtie">
        {layout && layout.w > 0 ? <Wires layout={layout} scroll={{ up: upScroll, down: downScroll }} ink={c.ink} /> : null}

        <View style={[styles.col, { flex: SIDE_FLEX, maxHeight: maxH }]}>
          {recipes.length > 1 && (
            <View style={styles.recipes} onLayout={remeasure}>
              <Text style={[styles.rl, { color: c.ink }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                {recipes.length} ways to make it
              </Text>
              <View style={[styles.seg, { borderColor: c.ink, backgroundColor: c.surface, marginLeft: DOT_ROOM }]} accessibilityRole="tablist" accessibilityLabel="Recipe">
                {recipes.map((r, i) => {
                  const on = r.id === recipeId;
                  return (
                    <Pressable
                      key={r.id}
                      onPress={() => setPicked(r.id)}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: on }}
                      style={({ pressed }) => [
                        styles.segBtn,
                        i > 0 && { borderTopWidth: 1.5, borderTopColor: c.ink },
                        { backgroundColor: on ? c.selected : pressed ? c.soft : 'transparent' },
                      ]}>
                      <Text style={[styles.segText, { color: on ? c.onSelected : c.ink, fontFamily: on ? Fonts.bold : Fonts.medium }]}>
                        {r.label ?? `Way ${i + 1}`}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}
          {list('up', column(up, 'up', 'Nothing comes before this. As far as physics can tell, this is where it starts.'))}
        </View>

        <View ref={focusRef} style={{ flex: MID_FLEX }} onLayout={remeasure}>
          <Focus v={v} />
        </View>

        <View style={[styles.col, { flex: SIDE_FLEX, maxHeight: maxH }]}>
          {list('down', column(v.down, 'down', 'Nothing on this map is built from it yet.'))}
        </View>
      </View>

      {/* The fact, then the item page's (/i/[slug]) "First appeared" row; the web's phone bowtie drops it from the card. */}
      <View style={[styles.fdetail, { borderTopColor: c.ink }]}>
        {v.item.fact ? <Text style={styles.fact}>{v.item.fact}</Text> : null}
        <When raw={v.item.firstAppeared} />
      </View>
    </View>
  );
}

/** The web's `.when .wl`: "First appeared", then the date in bold (or "Date not yet known"). */
function When({ raw }: { raw: string | null }) {
  const c = useTheme();
  const yr = formatFirstAppeared(raw);
  return (
    <View style={[styles.when, { borderTopColor: c.line }]} accessible accessibilityLabel={`First appeared: ${yr?.label ?? 'date not yet known'}`}>
      <Text style={[styles.whenLabel, { color: c.muted }]}>First appeared</Text>
      <Text style={[styles.whenValue, { color: yr ? c.ink : c.muted }, !yr && { fontFamily: Fonts.body, fontStyle: 'italic' }]}>
        {yr?.label ?? 'Date not yet known'}
      </Text>
    </View>
  );
}

/** Groups in the web's order (RORDER), tier then name inside each; empty groups dropped. */
function groupByType(edges: ExploreEdge[]): [LinkType, ExploreEdge[]][] {
  return RORDER.map(
    (t) =>
      [
        t,
        edges
          .filter((e) => e.type === t)
          .sort((a, b) => TIER_ORDER.indexOf(a.item.tier) - TIER_ORDER.indexOf(b.item.tier) || a.item.name.localeCompare(b.item.name)),
      ] as [LinkType, ExploreEdge[]],
  ).filter(([, list]) => list.length > 0);
}

/** A column edge's fade: the page colour to clear, shown only while there's more to scroll that way. */
function EdgeFade({ scroll, max, bg, edge }: { scroll: SharedValue<number>; max: SharedValue<number>; bg: string; edge: 'top' | 'bottom' }) {
  const id = `bowtie-fade-${edge}`;
  const style = useAnimatedStyle(() => {
    const room = edge === 'top' ? scroll.get() : max.get() - scroll.get();
    return { opacity: interpolate(room, [0, 16], [0, 1], 'clamp') };
  });
  return (
    <Animated.View pointerEvents="none" style={[styles.fade, edge === 'top' ? { top: 0 } : { bottom: 0 }, style]}>
      <Svg width="100%" height="100%" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={id} x1="0" y1={edge === 'top' ? '0' : '1'} x2="0" y2={edge === 'top' ? '1' : '0'}>
            <Stop offset="0" stopColor={bg} stopOpacity={1} />
            <Stop offset="1" stopColor={bg} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </Animated.View>
  );
}

/**
 * The web's `drawWires`: a cubic from each chip's inner edge to a point
 * spread down the card's side. Each wire reads its column's scroll offset
 * on the UI thread, so it slides with its chip; past the column's edge it
 * pins to the edge and fades out instead of pointing at a hidden chip.
 */
function Wires({ layout, scroll, ink }: { layout: Layout; scroll: Record<Side, SharedValue<number>>; ink: string }) {
  const wires: { chip: ChipBox; i: number; n: number }[] = [];
  (['up', 'down'] as const).forEach((side) => {
    const list = layout.chips.filter((ch) => ch.side === side);
    list.forEach((chip, i) => wires.push({ chip, i, n: list.length }));
  });
  return (
    <Svg width={layout.w} height={layout.h} style={StyleSheet.absoluteFill} pointerEvents="none" aria-hidden>
      {wires.map(({ chip, i, n }) => (
        <Wire
          key={`${chip.side}${chip.order}`}
          chip={chip}
          i={i}
          n={n}
          focus={layout.focus}
          port={layout.ports[chip.side]}
          scroll={scroll[chip.side]}
          ink={ink}
        />
      ))}
    </Svg>
  );
}

function Wire({
  chip,
  i,
  n,
  focus,
  port,
  scroll,
  ink,
}: {
  chip: ChipBox;
  i: number;
  n: number;
  focus: Box;
  port: Box;
  scroll: SharedValue<number>;
  ink: string;
}) {
  const base = chip.weak ? 0.35 : 0.7;
  const up = chip.side === 'up';
  const fy = focus.y + focus.h * (0.22 + 0.56 * (n > 1 ? i / (n - 1) : 0.5));
  // The chip's inner edge, in stage coordinates (the port's x plus the chip's x in its content).
  const cx = port.x + chip.x + (up ? chip.w : 0);
  const fx = up ? focus.x : focus.x + focus.w;
  const props = useAnimatedProps(() => {
    const raw = port.y + chip.y + chip.h / 2 - scroll.get();
    const lo = port.y;
    const hi = port.y + port.h;
    const cy = Math.min(hi, Math.max(lo, raw));
    const past = raw < lo ? lo - raw : raw > hi ? raw - hi : 0;
    const x1 = up ? cx : fx;
    const y1 = up ? cy : fy;
    const x2 = up ? fx : cx;
    const y2 = up ? fy : cy;
    const m = (x2 - x1) * 0.5;
    return {
      d: `M${x1} ${y1} C${x1 + m} ${y1}, ${x2 - m} ${y2}, ${x2} ${y2}`,
      strokeOpacity: base * Math.max(0, 1 - past / WIRE_FADE),
    };
  });
  const dash = chip.weak ? '2 5' : REL[chip.type].dash;
  return (
    <AnimatedPath
      animatedProps={props}
      fill="none"
      stroke={ink}
      strokeWidth={1.4}
      strokeDasharray={dash || undefined}
      strokeLinecap={dash ? 'round' : undefined}
    />
  );
}

/** A side chip: the tile over its name (two lines, as the web clamps), with the evidence dot on its outer corner. */
function Chip({
  edge,
  side,
  chipRef,
  onLayout,
  onPress,
  onLongPress,
  onEvidence,
}: {
  edge: ExploreEdge;
  side: Side;
  chipRef: (v: HostView | null) => void;
  onLayout: (e: LayoutChangeEvent) => void;
  onPress: () => void;
  onLongPress: () => void;
  onEvidence: () => void;
}) {
  const c = useTheme();
  const it = edge.item;
  return (
    <View ref={chipRef} onLayout={onLayout} style={styles.lk}>
      <Pressable
        onPress={onPress}
        onLongPress={onLongPress}
        delayLongPress={350}
        accessibilityRole="link"
        accessibilityLabel={`${cap(it.name)}, ${REL[edge.type][side].toLowerCase()}`}
        accessibilityHint="Long press for details"
        accessibilityActions={[{ name: 'longpress', label: 'Details' }]}
        onAccessibilityAction={(e) => e.nativeEvent.actionName === 'longpress' && onLongPress()}
        testID={`bowtie-chip-${it.code}`}
        style={({ pressed }) => [styles.chip, { borderColor: c.ink, backgroundColor: pressed ? c.soft : c.surface }]}>
        <ItemTile name={it.name} tier={it.tier} symbol={it.symbol} kind={it.kind} px={26} flat />
        <Text style={[styles.nm, { color: c.ink }]} numberOfLines={2}>
          {it.name}
        </Text>
      </Pressable>
      {edge.hasEvidence && <EvidenceDot confidence={edge.confidence} side={side} onPress={onEvidence} />}
    </View>
  );
}

/** The web's `.evb`: a ring in the confidence colour, filled when established or strong, half when debated, empty for a hypothesis. */
function EvidenceDot({ confidence, side, onPress }: { confidence: Confidence; side: Side; onPress: () => void }) {
  const c = useTheme();
  const colour = useConfidenceColour()(confidence);
  const fill = confidence === 'established' || confidence === 'strong' ? 1 : confidence === 'debated' ? 0.5 : 0;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Evidence for this link: ${confidence}`}
      hitSlop={10}
      style={[styles.evb, side === 'up' ? { left: -7 } : { right: -7 }]}>
      <View style={[styles.evRing, { borderColor: colour, boxShadow: `0 0 0 2px ${c.bg}` }]}>
        {fill > 0 && <View style={{ width: `${fill * 100}%`, height: '100%', backgroundColor: colour }} />}
      </View>
    </Pressable>
  );
}

/** The compact focus card: the two stats, the pictogram, the name, tier and kind. */
function Focus({ v }: { v: ExploreView }) {
  const it = v.item;
  const fill = TierFill[it.tier];
  return (
    <View style={[styles.focus, { backgroundColor: fill }]} accessibilityRole="summary" testID="bowtie-focus">
      <View style={styles.stats}>
        <View style={{ flex: 1 }}>
          <Text style={styles.statValue}>{v.stepsFromBigBang ?? '—'}</Text>
          <Text style={styles.statLabel}>{v.stepsFromBigBang === 0 ? 'this is the start' : 'steps from the big bang'}</Text>
        </View>
        <View style={{ flex: 1, alignItems: 'flex-end' }}>
          <Text style={styles.statValue}>{v.ancestorCount}</Text>
          <Text style={[styles.statLabel, { textAlign: 'right' }]}>things can go into it</Text>
        </View>
      </View>
      <View style={styles.fhead}>
        <View>
          <ItemTile name={it.name} tier={it.tier} symbol={it.symbol} kind={it.kind} px={it.symbol && it.kind === 'element' ? 64 : 72} bare />
          {it.kind !== 'element' && it.symbol ? (
            <Text style={styles.fsym} aria-hidden>
              {it.symbol}
            </Text>
          ) : null}
        </View>
        <Text style={styles.fname} accessibilityRole="header">
          {it.name}
        </Text>
        <View style={styles.pills}>
          <Text style={[styles.pill, { backgroundColor: TileInk, color: fill, fontFamily: Fonts.monoMedium }]}>{TierName[it.tier]}</Text>
          <Text style={styles.pill}>{it.subkindLabel ?? kindLabel(it.kind)}</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stagehead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  headText: { fontFamily: Fonts.mono, fontSize: 10, letterSpacing: 0.6, textTransform: 'uppercase' },
  stage: { flexDirection: 'row', alignItems: 'center', gap: COL_GAP, paddingVertical: 4 },
  col: { minWidth: 0, gap: 10 },
  port: { flexShrink: 1, minHeight: 0 },
  colContent: { gap: 10, paddingTop: DOT_ROOM, paddingBottom: 4 },
  fade: { position: 'absolute', left: 0, right: 0, height: EDGE_FADE },
  group: { gap: 5 },
  glabel: { fontFamily: Fonts.mono, fontSize: 9, lineHeight: 12, letterSpacing: 0.45, textTransform: 'uppercase' },
  lk: { position: 'relative' },
  chip: {
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 3,
    paddingVertical: 4,
    borderWidth: 1.5,
    borderRadius: 3,
    minHeight: 44,
  },
  nm: { fontFamily: Fonts.body, fontSize: 11, lineHeight: 13, textAlign: 'center' },
  evb: { position: 'absolute', top: -7, width: 18, height: 18, alignItems: 'center', justifyContent: 'center', zIndex: 1 },
  evRing: { width: 10, height: 10, borderRadius: 5, borderWidth: 2, overflow: 'hidden', flexDirection: 'row' },
  empty: { fontFamily: Fonts.body, fontStyle: 'italic', fontSize: 11, lineHeight: 15 },
  recipes: { gap: 4 },
  rl: { fontFamily: Fonts.mono, fontSize: 9, letterSpacing: 0.2, textTransform: 'uppercase', textAlign: 'right' },
  seg: { borderWidth: 1.5, borderRadius: 3, overflow: 'hidden' },
  segBtn: { minHeight: 44, paddingHorizontal: 6, paddingVertical: 4, alignItems: 'center', justifyContent: 'center' },
  segText: { fontSize: 11, lineHeight: 14, textAlign: 'center' },
  focus: {
    borderWidth: 2,
    borderColor: TileInk,
    borderRadius: 4,
    paddingTop: 9,
    paddingHorizontal: 9,
    paddingBottom: 11,
    gap: 8,
    boxShadow: `3px 3px 0 ${TileInk}`,
  },
  stats: { flexDirection: 'row', gap: 4 },
  statValue: { fontFamily: Fonts.monoMedium, fontSize: 17, lineHeight: 19, color: TileInk },
  statLabel: { fontFamily: Fonts.body, fontSize: 9, lineHeight: 11, color: TileInk },
  fhead: { alignItems: 'center', gap: 6 },
  fsym: {
    position: 'absolute',
    right: -24,
    top: 0,
    fontFamily: Fonts.monoMedium,
    fontSize: 10,
    color: TileInk,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: TileInk,
    borderRadius: 3,
    paddingHorizontal: 4,
    overflow: 'hidden',
  },
  fname: { fontFamily: Fonts.heavy, fontSize: 21, lineHeight: 23, letterSpacing: -0.4, color: TileInk, textAlign: 'center' },
  pills: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 4 },
  pill: {
    fontFamily: Fonts.mono,
    fontSize: 9,
    lineHeight: 12,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    color: TileInk,
    borderWidth: 1.5,
    borderColor: TileInk,
    borderRadius: 3,
    paddingHorizontal: 4,
    paddingVertical: 1,
    overflow: 'hidden',
  },
  fdetail: { borderTopWidth: 1.5, paddingTop: 14, marginTop: 18 },
  fact: { fontSize: 15, lineHeight: 22 },
  when: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, marginTop: 12, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
  whenLabel: { fontFamily: Fonts.body, fontSize: 13, lineHeight: 18 },
  whenValue: { fontFamily: Fonts.bold, fontSize: 15, lineHeight: 20, flexShrink: 1, textAlign: 'right' },
});
