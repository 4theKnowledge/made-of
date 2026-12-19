import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Defs, Line, Path, Pattern, Rect } from 'react-native-svg';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { Text } from '@/components/text';
import { Fonts, TierFill, TileInk, type Palette } from '@/constants/theme';

import type { CatalogItem, CombineView, Mission } from './api';
import { STREAK_MAX, STREAK_STEP } from './core';
import { focusLabel, MISSIONS_PER_LEVEL, missionLabel, missionReward, START_LIVES, turnsLeft, URGENT_TURNS } from './format';
import { TileFace } from './tile';
import type { HelperMode } from './use-combine-run';
import { Glow } from '@/components/glow';

/** The challenge glow's half-breath (T-0737): quicker than a focus glow. */
export const CHALLENGE_PACE = 650;

/**
 * The board's heads-up rows, in the web's order (D12): the top bar (score
 * or turns, the mode button, More), the tip line, the level and missions
 * strip (or the daily's progress). The run's history is a button under
 * the board now (T-0596).
 */

/** What a helper mode asks for: spoken to screen readers (the web's phone layout shows no tip). */
export function helperInstruction(mode: HelperMode | null, moveFrom: number | null): string | null {
  switch (mode) {
    case 'clear':
      return 'Tap a tile to clear it.';
    case 'shore':
      return 'Tap a crumbling tile to steady it.';
    case 'pluck':
      return 'Tap a tile to stash it in your hold.';
    case 'move':
      return moveFrom == null ? 'Tap a tile to move. Moving isn’t a turn.' : 'Now tap where it should go.';
    case 'redraw':
      return 'Tap a mission to trade it for a new one. Not a turn.';
    default:
      return null;
  }
}

/**
 * The web's `.cbchain` pills: "×N chain" while a chain plays, and
 * "Close call! +N" in the middle of the screen. Both bump in (cbbump .4s).
 */
export function FxPill({ text, colors, centre }: { text: string; colors: Palette; centre?: boolean }) {
  const s = useSharedValue(0.5);
  useEffect(() => {
    s.set(0.5);
    s.set(withTiming(1, { duration: 400, easing: Easing.bezier(0.2, 0.9, 0.3, 1.4) }));
  }, [text, s]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: s.get() }] }));
  return (
    <View pointerEvents="none" style={centre ? styles.pillCentre : styles.pillTop}>
      <Animated.View
        accessibilityLiveRegion="polite"
        aria-live="polite"
        style={[styles.pill, { borderColor: TileInk, backgroundColor: TierFill.N }, centre && { boxShadow: `3px 3px 0 ${TileInk}` }, style]}>
        <Text style={styles.pillText}>{text}</Text>
      </Animated.View>
    </View>
  );
}

/** The mission pills and the daily's bar are a fixed height so the board
 *  keeps its room (C63): their text grows with the phone's text size only
 *  this far, which still fits two lines in a pill (T-0627). */
const PILL_MAX_SCALE = 1.2;

/** A finished or missed card holds its slot this long before the new one
 *  shows (T-0744), and longer until the new one arrives. */
const GHOST_MS = 900;

interface Ghost {
  m: Mission;
  ok: boolean;
  /** Its slot, and how many cards the row had. */
  index: number;
  len: number;
  /** Still inside GHOST_MS. */
  held: boolean;
}

/**
 * The mission row's cards with a finished or missed one kept in its slot
 * (T-0744): the device predicts a finish without the next card (the
 * server deals it), so the row went from three cards to two and back. A
 * card that left with a matching mission-log line holds its place, marked,
 * until GHOST_MS has passed and its replacement is in. A redraw logs
 * nothing, so it swaps straight away. Challenges change the row's shape
 * anyway and are left out.
 */
function useMissionSlots(view: CombineView): { m: Mission; ghost?: 'done' | 'missed' }[] {
  const missions = view.missions ?? [];
  const [seen, setSeen] = useState({ missions: view.missions, moves: view.moves });
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  if (seen.missions !== view.missions) {
    const prev = seen.missions ?? [];
    setSeen({ missions: view.missions, moves: view.moves });
    const ids = new Set(missions.map((m) => m.id));
    const chal = prev.some((m) => m.challenge) || missions.some((m) => m.challenge);
    const log = (view.missionLog ?? []).filter((e) => e.at >= seen.moves);
    const add: Ghost[] = [];
    if (!chal) {
      prev.forEach((m, index) => {
        if (ids.has(m.id)) return;
        const i = log.findIndex((e) => e.kind === m.kind && e.target === m.target && e.need === m.need);
        if (i < 0) return;
        const [e] = log.splice(i, 1);
        add.push({ m: e.ok ? { ...m, have: m.need } : m, ok: e.ok, index, len: prev.length, held: true });
      });
    }
    const keep = chal ? [] : ghosts.filter((g) => (g.held || missions.length < g.len) && !add.some((a) => a.index === g.index));
    if (add.length || keep.length !== ghosts.length) setGhosts([...keep, ...add]);
  }
  const heldKey = ghosts.filter((g) => g.held).map((g) => g.m.id).join(',');
  useEffect(() => {
    if (!heldKey) return;
    const t = setTimeout(() => setGhosts((gs) => gs.map((g) => (g.held ? { ...g, held: false } : g))), GHOST_MS);
    return () => clearTimeout(t);
  }, [heldKey]);
  const out: { m: Mission; ghost?: 'done' | 'missed' }[] = missions.map((m) => ({ m }));
  for (const g of [...ghosts].sort((a, b) => a.index - b.index)) {
    const gap = out.length < g.len;
    if (!g.held && !gap) continue;
    const slot = { m: g.m, ghost: g.ok ? ('done' as const) : ('missed' as const) };
    if (gap) out.splice(Math.min(g.index, out.length), 0, slot);
    else out[g.index] = slot;
  }
  return out;
}

/** A card's border as its progress (T-0744): a stroke around the rounded
 *  card from the top left, clockwise, `frac` of the way. Measured, since
 *  the card's size comes from the row. Sits over the card's own border. */
function ProgressBorder({ frac, color }: { frac: number; color: string }) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const sw = 1.5;
  const r = 5 - sw / 2;
  const w = size ? size.w - sw : 0;
  const h = size ? size.h - sw : 0;
  const perimeter = 2 * (w + h) - (8 - 2 * Math.PI) * r;
  const f = Math.max(0, Math.min(1, frac));
  // An explicit outline from just past the top-left corner, clockwise: a
  // Rect's stroke starts elsewhere on iOS (T-0749).
  const x0 = sw / 2;
  const y0 = sw / 2;
  const x1 = x0 + w;
  const y1 = y0 + h;
  const outline =
    `M ${x0 + r} ${y0} H ${x1 - r} A ${r} ${r} 0 0 1 ${x1} ${y0 + r} V ${y1 - r} A ${r} ${r} 0 0 1 ${x1 - r} ${y1} ` +
    `H ${x0 + r} A ${r} ${r} 0 0 1 ${x0} ${y1 - r} V ${y0 + r} A ${r} ${r} 0 0 1 ${x0 + r} ${y0} Z`;
  return (
    <View
      pointerEvents="none"
      style={styles.overBorder}
      onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {size && f > 0 ? (
        <Svg width={size.w} height={size.h}>
          <Path d={outline} fill="none" stroke={color} strokeWidth={sw} strokeDasharray={f >= 1 ? undefined : [perimeter * f, perimeter]} />
        </Svg>
      ) : null}
    </View>
  );
}

/** Diagonal hatching over a finished (green) or missed (red) card (T-0744). */
function Hatch({ color, id }: { color: string; id: string }) {
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.hatch]}>
      <Svg width="100%" height="100%">
        <Defs>
          <Pattern id={id} width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <Line x1={0} y1={0} x2={0} y2={6} stroke={color} strokeWidth={2} strokeOpacity={0.28} />
          </Pattern>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

/** Level and lives, then the three mission cards (endless), or the daily's bar. */
export function Progress({
  view,
  items,
  colors,
  onOpen,
  onItem,
  redrawing = false,
  onRedraw,
}: {
  /** Redraw armed (T-0725): a tap on a mission card trades it. */
  redrawing?: boolean;
  onRedraw?: (index: number) => void;
  view: CombineView;
  items: ReadonlyMap<string, CatalogItem>;
  colors: Palette;
  onOpen: () => void;
  /** Tap a daily target tile: its item card (T-0643). */
  onItem?: (id: string) => void;
}) {
  const slots = useMissionSlots(view);
  if (view.missions) {
    const level = view.chapter + 1;
    // D24: level and lives moved to the header; the missions get the width,
    // with a thin bar under them for progress to the next level.
    const toNext = MISSIONS_PER_LEVEL - view.levelProgress;
    // T-0722: the streak and what it adds to the next mission, beside the
    // bar. The row keeps its height with no streak, so nothing jumps.
    const streak = view.missionStreak ?? 0;
    const streakPct = Math.round(STREAK_STEP * Math.min(streak, STREAK_MAX) * 100);
    const chal = view.missions.find((m) => m.challenge) ?? null;
    // T-0839: the level's focus, after the bar (or the streak).
    const focus = focusLabel(view.focus, items);
    return (
      <View style={styles.missionsWrap}>
      <View style={styles.missions}>
        {slots.map(({ m, ghost }, index) => {
          const left = ghost ? null : turnsLeft(m, view.moves);
          const urgent = left != null && left <= URGENT_TURNS;
          const label = missionLabel(m, items);
          // A challenge (T-0724): the one card, on a red ground (T-0743), with its kicker.
          const ch = !!m.challenge;
          const ink = ch ? colors.bg : colors.ink;
          const pick = redrawing && !ch && !ghost;
          const mark = ghost === 'done' ? colors.good : ghost === 'missed' ? colors.bad : null;
          return (
            <Pressable
              key={ghost ? `${m.id}:${ghost}` : m.id}
              onPress={pick && onRedraw ? () => onRedraw(view.missions!.findIndex((x) => x.id === m.id)) : onOpen}
              accessibilityHint={pick ? 'Trades this mission for a new one' : undefined}
              accessibilityRole="button"
              accessibilityLabel={
                ghost
                  ? `Mission ${ghost === 'done' ? 'done' : 'missed'}: ${label}.`
                  : `${ch ? 'Challenge' : 'Mission'}: ${label}. ${m.have} of ${m.need}.${left != null ? ` ${left} turns left.` : ''} Reward ${missionReward(m)}.`
              }
              style={[
                styles.mission,
                {
                  // T-0744: the border is the progress; its base is faint.
                  borderColor: pick ? colors.accent : mark ?? (ch ? colors.bad : colors.line),
                  borderStyle: pick ? 'dashed' : 'solid',
                  backgroundColor: ch ? colors.bad : colors.surface,
                },
              ]}>
              {ch ? <Glow color={colors.bad} radius={5} ring={2} blur={14} pace={CHALLENGE_PACE} /> : null}
              {mark ? <Hatch color={mark} id={`hatch-${index}`} /> : null}
              {!mark && !pick ? <ProgressBorder frac={m.need > 0 ? m.have / m.need : 0} color={ink} /> : null}
              {ch ? (
                // T-0737: kicker and reward over the target, the count on its
                // own, so nothing wraps out of the 40pt row.
                <View style={styles.challengeBody}>
                  <Text numberOfLines={1} maxFontSizeMultiplier={PILL_MAX_SCALE} style={[styles.challengeK, { color: ink }]}>
                    CHALLENGE · {missionReward(m)}
                  </Text>
                  <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} maxFontSizeMultiplier={PILL_MAX_SCALE} style={[styles.missionText, { color: ink }]}>
                    {label}
                  </Text>
                </View>
              ) : (
                <Text numberOfLines={2} maxFontSizeMultiplier={PILL_MAX_SCALE} style={[styles.missionText, { color: ink }]}>
                  {label}
                  {m.need > 1 && !ghost ? <Text style={styles.missionCount}> {m.have}/{m.need}</Text> : null}
                </Text>
              )}
              {ch && m.need > 1 ? (
                <Text maxFontSizeMultiplier={PILL_MAX_SCALE} style={[styles.challengeCount, { color: ink }]}>
                  {m.have}/{m.need}
                </Text>
              ) : null}
              {mark ? (
                <Text maxFontSizeMultiplier={PILL_MAX_SCALE} style={[styles.ghostText, { color: mark }]}>
                  {ghost === 'done' ? 'DONE' : 'MISSED'}
                </Text>
              ) : null}
              {left != null ? (
                <View style={[styles.turns, { backgroundColor: urgent ? colors.bad : colors.soft }]}>
                  <Text maxFontSizeMultiplier={PILL_MAX_SCALE} style={[styles.turnsText, { color: urgent ? '#FFFFFF' : colors.ink }]}>
                    {left}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
        {/* T-0750: during a challenge the card's border and count already
            show its progress, so the row stays empty (its height kept, so
            the board doesn't move). */}
        <View style={styles.levelRow}>
          {chal ? null : (
            <>
              <Pressable
                onPress={onOpen}
                accessibilityRole="progressbar"
                accessibilityLabel={`Level ${level}. ${toNext} mission${toNext === 1 ? '' : 's'} to the next level.${focus ? ` Focus: ${focus}.` : ''}`}
                accessibilityValue={{ min: 0, max: MISSIONS_PER_LEVEL, now: view.levelProgress }}
                hitSlop={6}
                style={[styles.levelBar, { backgroundColor: colors.line }]}>
                <View style={[styles.levelFill, { width: `${Math.round((view.levelProgress / MISSIONS_PER_LEVEL) * 100)}%`, backgroundColor: colors.ink }]} />
              </Pressable>
              {streak > 0 ? (
                <Text
                  maxFontSizeMultiplier={PILL_MAX_SCALE}
                  accessibilityLabel={`${streak} mission${streak === 1 ? '' : 's'} in a row. The next one pays ${streakPct}% more.`}
                  style={[styles.streak, { color: streak >= 2 ? colors.accent : colors.muted }]}>
                  {streak}-mission streak · +{streakPct}% pay
                </Text>
              ) : null}
              {focus ? (
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={PILL_MAX_SCALE}
                  importantForAccessibility="no"
                  accessibilityElementsHidden
                  style={[styles.streak, styles.focus, { color: colors.muted }]}>
                  {focus}
                </Text>
              ) : null}
            </>
          )}
        </View>
      </View>
    );
  }
  const manifest = view.mode === 'daily' && view.manifest && view.manifest.length > 0 ? view.manifest : null;
  if (manifest) return <DailyStrip view={view} manifest={manifest} items={items} colors={colors} onOpen={onOpen} onItem={onItem} />;
  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={`Chapter ${view.chapter + 1}`}
      style={[styles.bar, { borderColor: colors.ink, backgroundColor: colors.surface }]}>
      <Text maxFontSizeMultiplier={PILL_MAX_SCALE} style={[styles.barLabel, { color: colors.ink }]}>
        Ch {view.chapter + 1}
      </Text>
      <Text variant="mono" numberOfLines={1} maxFontSizeMultiplier={PILL_MAX_SCALE} style={[styles.barNext, { color: colors.ink }]}>
        {view.found.length} found ›
      </Text>
    </Pressable>
  );
}

/** A daily target tile's side in the strip, and its pitch (side + gap). */
const TARGET = 32;
const TARGET_PITCH = TARGET + 5;
/** The core/bonus divider with its margins and extra gap, and the strip's side padding. */
const DIVIDER_W = 1 + 2 * 1 + 5;
const STRIP_PAD = 2 * 4;

/**
 * The daily's strip (T-0643): today's items as small tiles, so the player
 * sees what they're after without opening the list. Found ones dim and
 * tick; a tap opens the item's card (its name). The ★ bonus tiles follow
 * the core ones after a divider while they all fit the strip (T-0644);
 * when they don't, the bonus drops to the end chip ("★ 1/3"), which
 * otherwise shows the core count. The chip opens the full list.
 */
function DailyStrip({
  view,
  manifest,
  items,
  colors,
  onOpen,
  onItem,
}: {
  view: CombineView;
  manifest: string[];
  items: ReadonlyMap<string, CatalogItem>;
  colors: Palette;
  onOpen: () => void;
  onItem?: (id: string) => void;
}) {
  const [width, setWidth] = useState<number | null>(null);
  const got = new Set([...view.manifestFound, ...view.bonusFound]);
  const found = manifest.filter((id) => got.has(id)).length;
  const total = manifest.length;
  const bonusIds = (view.bonus ?? []).filter((id) => items.has(id));
  const bonus = view.bonus?.length ?? 0;
  const need = (manifest.length + bonusIds.length) * TARGET_PITCH + DIVIDER_W + STRIP_PAD;
  // Before the first layout, assume they fit: a short list is the norm.
  const inline = bonusIds.length > 0 && (width === null || need <= width);
  const chip = bonus > 0 && !inline ? `★ ${view.bonusFound.length}/${bonus}` : `${found}/${total}`;
  const tile = (id: string, isBonus: boolean) => {
    const it = items.get(id);
    if (!it) return null;
    const f = got.has(id);
    const name = `${it.name.charAt(0).toUpperCase()}${it.name.slice(1)}`;
    const badge = f ? '✓' : isBonus ? '★' : null;
    return (
      <Pressable
        key={id}
        onPress={onItem ? () => onItem(id) : onOpen}
        accessibilityRole="button"
        accessibilityLabel={`${name}, ${f ? 'found' : isBonus ? 'bonus' : 'to find'}`}
        hitSlop={{ top: 4, bottom: 4 }}
        style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
        <View style={f ? styles.foundTile : null}>
          <TileFace item={it} size={TARGET} label={false} />
        </View>
        {badge ? (
          <View style={[styles.tick, { backgroundColor: f ? colors.good : colors.ink, borderColor: colors.surface }]}>
            <Text maxFontSizeMultiplier={1} style={[styles.tickText, { color: colors.bg }]}>
              {badge}
            </Text>
          </View>
        ) : null}
      </Pressable>
    );
  };
  return (
    <View style={[styles.daily, { borderColor: colors.ink, backgroundColor: colors.surface }]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        style={styles.dailyScroll}
        contentContainerStyle={styles.dailyTiles}
        accessibilityRole="list"
        accessibilityLabel={`Today’s list, ${found} of ${total} found`}>
        {manifest.map((id) => tile(id, false))}
        {inline ? <View style={[styles.dailyDivider, { backgroundColor: colors.line }]} /> : null}
        {inline ? bonusIds.map((id) => tile(id, true)) : null}
      </ScrollView>
      <Pressable
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={`Today’s list. ${found} of ${total} found${bonus > 0 ? `, bonus ${view.bonusFound.length} of ${bonus}` : ''}`}
        hitSlop={6}
        style={({ pressed }) => [styles.dailyChip, { borderLeftColor: colors.line, opacity: pressed ? 0.6 : 1 }]}>
        <Text variant="mono" numberOfLines={1} maxFontSizeMultiplier={PILL_MAX_SCALE} style={[styles.dailyChipText, { color: colors.ink }]}>
          {chip} ›
        </Text>
      </Pressable>
    </View>
  );
}

export function Lives({ lives, colors, size = 7 }: { lives: number; colors: Palette; size?: number }) {
  return (
    <View style={styles.lives} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {Array.from({ length: START_LIVES }, (_, i) => (
        <View
          key={i}
          style={{ width: size, height: size, borderWidth: 1, borderColor: colors.ink, borderRadius: 1, backgroundColor: i < lives ? colors.ink : 'transparent' }}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  score: { marginRight: 'auto' },
  scoreBlock: { minWidth: 52, justifyContent: 'center' },
  big: { fontFamily: Fonts.monoMedium, fontSize: 28, lineHeight: 30 },
  small: { fontSize: 12, lineHeight: 15 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 40,
    paddingHorizontal: 10,
    borderWidth: 1.5,
    borderRadius: 6,
    maxWidth: 190,
  },
  chipText: { fontFamily: Fonts.bold, fontSize: 13, flexShrink: 1 },
  day: { fontSize: 10, lineHeight: 12, letterSpacing: 0.4 },
  more: { minWidth: 44, minHeight: 40, borderWidth: 1.5, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  moreText: { fontFamily: Fonts.bold, fontSize: 11, letterSpacing: 1 },
  pillTop: { position: 'absolute', top: 6, left: 0, right: 0, alignItems: 'center', zIndex: 30 },
  pillCentre: { position: 'absolute', top: '40%', left: 0, right: 0, alignItems: 'center', zIndex: 90 },
  pill: { paddingHorizontal: 9, paddingVertical: 3, borderWidth: 1.5, borderRadius: 3 },
  pillText: { fontFamily: Fonts.bold, fontSize: 14, lineHeight: 18, color: TileInk },
  missionsWrap: { gap: 4 },
  missions: { flexDirection: 'row', gap: 4, height: 40 },
  levelRow: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 14 },
  levelBar: { flex: 1, height: 3, borderRadius: 2, overflow: 'hidden' },
  streak: { fontFamily: Fonts.mono, fontSize: 11, lineHeight: 14 },
  focus: { flexShrink: 1, maxWidth: '40%' },
  levelFill: { height: 3 },
  level: { borderWidth: 1.5, borderRadius: 5, paddingHorizontal: 7, alignItems: 'center', justifyContent: 'center', gap: 3 },
  levelText: { fontFamily: Fonts.bold, fontSize: 12 },
  lives: { flexDirection: 'row', gap: 2 },
  mission: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1.5,
    borderRadius: 5,
    paddingLeft: 7,
    paddingRight: 4,
  },
  missionText: { flex: 1, minWidth: 0, fontFamily: Fonts.bold, fontSize: 11, lineHeight: 13 },
  missionCount: { fontFamily: Fonts.mono, fontSize: 10 },
  ghostText: { fontFamily: Fonts.monoMedium, fontSize: 9, letterSpacing: 1 },
  hatch: { borderRadius: 3.5, overflow: 'hidden' },
  overBorder: { position: 'absolute', top: -1.5, left: -1.5, right: -1.5, bottom: -1.5 },
  challengeK: { fontFamily: Fonts.monoMedium, fontSize: 9, lineHeight: 11, letterSpacing: 1 },
  challengeBody: { flex: 1, minWidth: 0, gap: 1 },
  challengeCount: { fontFamily: Fonts.monoMedium, fontSize: 13 },
  turns: { minWidth: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3 },
  turnsText: { fontFamily: Fonts.monoMedium, fontSize: 10 },
  bar: {
    height: 30,
    borderWidth: 1.5,
    borderRadius: 5,
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
  },
  daily: { height: 40, borderWidth: 1.5, borderRadius: 5, flexDirection: 'row', alignItems: 'center', overflow: 'hidden' },
  dailyScroll: { flex: 1, minWidth: 0 },
  dailyTiles: { alignItems: 'center', gap: 5, paddingHorizontal: 4 },
  dailyDivider: { width: 1, height: 22, marginHorizontal: 1 },
  foundTile: { opacity: 0.4 },
  tick: { position: 'absolute', right: -3, top: -3, width: 14, height: 14, borderRadius: 7, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  tickText: { fontSize: 8, lineHeight: 10, fontFamily: Fonts.bold },
  dailyChip: { alignSelf: 'stretch', justifyContent: 'center', paddingHorizontal: 10, borderLeftWidth: 1 },
  dailyChipText: { fontSize: 11 },
  barLabel: { fontFamily: Fonts.bold, fontSize: 13 },
  barNext: { fontSize: 11, flexShrink: 1, minWidth: 0, marginLeft: 8 },
});
