import { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';

import { Text } from '@/components/text';
import { Fonts, TierFill, TileInk, type Palette } from '@/constants/theme';

import type { CatalogItem, CombineView, Preview } from './api';
import { MISSIONS_PER_LEVEL, missionLabel, missionReward, shortDay, START_LIVES, turnsLeft, URGENT_TURNS } from './format';
import { Spot } from './spot';
import { TileFace } from './tile';
import type { HelperMode } from './use-combine-run';

/**
 * The board's heads-up rows, in the web's order (D12): the top bar (score
 * or turns, the mode button, More), the tip line, the level and missions
 * strip (or the daily's progress), then the run's history.
 */

export function TopBar({
  view,
  best,
  themeName,
  colors,
  onMode,
  onMore,
  spot = null,
}: {
  /** The tutorial's spotlight: score or more. */
  spot?: string | null;
  view: CombineView;
  best: number;
  themeName: string;
  colors: Palette;
  onMode: () => void;
  onMore: () => void;
}) {
  const daily = view.mode === 'daily';
  const turns = view.coreTurns ?? view.moves;
  const shownBest = Math.max(best, view.over ? view.score : 0);
  return (
    <View style={styles.top}>
      {daily ? (
        <View
          style={styles.score}
          accessible
          accessibilityLabel={view.coreTurns != null ? `Core found in ${view.coreTurns} turns` : `${view.moves} turns so far, fewer ranks higher`}
          testID="combine-score">
          <Text style={[styles.big, { color: colors.ink }]}>{turns.toLocaleString('en')}</Text>
          <Text variant="muted" style={styles.small}>
            {view.coreTurns != null ? 'turns · core done' : `turn${view.moves === 1 ? '' : 's'} · fewer wins`}
          </Text>
        </View>
      ) : (
        <Spot on={spot === 'score'} colors={colors} radius={6} style={styles.score}>
          <View accessible accessibilityLabel={`Score ${view.score}, best ${shownBest}`} testID="combine-score">
            <Text style={[styles.big, { color: colors.ink }]}>{view.score.toLocaleString('en')}</Text>
            <Text variant="muted" style={styles.small}>
              best {shownBest.toLocaleString('en')}
            </Text>
          </View>
        </Spot>
      )}
      <Pressable
        onPress={onMode}
        accessibilityRole="button"
        accessibilityLabel={`Theme: ${daily ? `Daily, ${view.daily}` : `Endless, ${themeName}`}. Change theme`}
        style={({ pressed }) => [
          styles.chip,
          { borderColor: daily ? colors.accent : colors.ink, backgroundColor: pressed ? colors.soft : colors.surface },
        ]}>
        <Svg width={14} height={14} viewBox="0 0 24 24" aria-hidden>
          <Path
            d={
              daily
                ? 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4'
                : 'M8 8c-2.76 0-5 1.79-5 4s2.24 4 5 4c1.75 0 3.19-.72 4-1.84C12.81 15.28 14.25 16 16 16c2.76 0 5-1.79 5-4s-2.24-4-5-4c-1.75 0-3.19.72-4 1.84C11.19 8.72 9.75 8 8 8z'
            }
            fill="none"
            stroke={daily ? colors.accent : colors.ink}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
        <Text style={[styles.chipText, { color: colors.ink }]} numberOfLines={1}>
          {daily ? 'Daily' : view.mode === 'fast' ? 'Fast' : 'Endless'}
        </Text>
        {daily && view.daily ? (
          <Text variant="mono" style={[styles.day, { color: colors.accent }]}>
            {shortDay(view.daily).toUpperCase()}
          </Text>
        ) : null}
        <Svg width={14} height={14} viewBox="0 0 24 24" aria-hidden>
          <Path d="M6 9l6 6 6-6" fill="none" stroke={colors.ink} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      </Pressable>
      <Spot on={spot === 'more'} colors={colors} radius={6}>
      <Pressable
        onPress={onMore}
        accessibilityRole="button"
        accessibilityLabel="More"
        style={({ pressed }) => [styles.more, { borderColor: colors.ink, backgroundColor: pressed ? colors.soft : colors.surface }]}>
        <Svg width={18} height={18} viewBox="0 0 24 24" aria-hidden>
          <Circle cx={12} cy={5} r={1.8} fill={colors.ink} />
          <Circle cx={12} cy={12} r={1.8} fill={colors.ink} />
          <Circle cx={12} cy={19} r={1.8} fill={colors.ink} />
        </Svg>
      </Pressable>
      </Spot>
    </View>
  );
}

export function TipLine({
  view,
  notice,
  selected,
  preview,
  helperMode,
  moveFrom,
  colors,
  bottom,
}: {
  /** Distance from the board area's bottom to just above the board. */
  bottom?: number;
  view: CombineView;
  notice: string | null;
  selected: boolean;
  preview: Record<string, Preview> | null;
  helperMode: HelperMode | null;
  moveFrom: number | null;
  colors: Palette;
}) {
  let tip: string;
  if (notice) tip = notice;
  else if (view.over) tip = 'Game over.';
  else if (view.choosing) tip = 'These make more than one thing. Pick one.';
  else if (helperMode === 'clear') tip = 'Tap a tile to clear it.';
  else if (helperMode === 'shore') tip = 'Tap a crumbling tile to steady it.';
  else if (helperMode === 'pluck') tip = 'Tap a tile to pull it into hold.';
  else if (helperMode === 'pull') tip = 'Tap something in your history to pull it into hold.';
  else if (helperMode === 'move') tip = moveFrom == null ? 'Tap a tile to move. Moving isn’t a turn.' : 'Now tap where it should go.';
  else if (selected) {
    tip =
      preview && Object.keys(preview).length > 0
        ? 'Glowing squares make things you’ve found before. New combos don’t glow: try things.'
        : view.found.length
          ? 'No combo you know of. Try somewhere new, or place it where it can wait.'
          : 'Nothing glows until you’ve found it. Drop it on, or beside, things that might go with it.';
  } else tip = '';
  // A pill floating just above the board: it takes no layout space, so the
  // board never shifts under a held tile (drops hit-test its measured frame),
  // and the idle board has no empty row.
  return (
    <View pointerEvents="none" style={[styles.tipWrap, bottom != null && { bottom }]}>
      {tip ? (
        <Text
          accessibilityLiveRegion="polite"
          aria-live="polite"
          numberOfLines={2}
          style={[
            styles.tip,
            {
              color: notice ? colors.ink : colors.muted,
              fontFamily: notice ? Fonts.medium : Fonts.body,
              backgroundColor: colors.surface,
              borderColor: colors.ink,
              boxShadow: `2px 2px 0 ${colors.ink}`,
            },
          ]}>
          {tip}
        </Text>
      ) : null}
    </View>
  );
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

/** Level and lives, then the three mission cards (endless), or the daily's bar. */
export function Progress({
  view,
  items,
  colors,
  onOpen,
}: {
  view: CombineView;
  items: ReadonlyMap<string, CatalogItem>;
  colors: Palette;
  onOpen: () => void;
}) {
  if (view.missions) {
    const level = view.chapter + 1;
    return (
      <View style={styles.missions}>
        <Pressable
          onPress={onOpen}
          accessibilityRole="button"
          accessibilityLabel={`Level ${level}.${view.lives != null ? ` ${view.lives} of ${START_LIVES} lives.` : ''} ${MISSIONS_PER_LEVEL - view.levelProgress} missions to the next level.`}
          style={[styles.level, { borderColor: colors.ink, backgroundColor: colors.surface }]}>
          <Text style={[styles.levelText, { color: colors.ink }]}>Lv {level}</Text>
          {view.lives != null ? <Lives lives={view.lives} colors={colors} /> : null}
        </Pressable>
        {view.missions.map((m) => {
          const left = turnsLeft(m, view.moves);
          const urgent = left != null && left <= URGENT_TURNS;
          const label = missionLabel(m, items);
          return (
            <Pressable
              key={m.id}
              onPress={onOpen}
              accessibilityRole="button"
              accessibilityLabel={`Mission: ${label}. ${m.have} of ${m.need}.${left != null ? ` ${left} turns left.` : ''} Reward ${missionReward(m)}.`}
              style={[styles.mission, { borderColor: colors.ink, backgroundColor: colors.surface }]}>
              <Text numberOfLines={2} style={[styles.missionText, { color: colors.ink }]}>
                {label}
                {m.need > 1 ? <Text style={styles.missionCount}> {m.have}/{m.need}</Text> : null}
              </Text>
              {left != null ? (
                <View style={[styles.turns, { backgroundColor: urgent ? colors.bad : colors.soft }]}>
                  <Text style={[styles.turnsText, { color: urgent ? '#FFFFFF' : colors.ink }]}>{left}</Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    );
  }
  const manifest = view.mode === 'daily' && view.manifest && view.manifest.length > 0 ? view.manifest : null;
  const total = manifest?.length ?? 0;
  const found = view.manifestFound.length;
  const pct = manifest ? Math.min(1, found / Math.max(1, total)) : 0;
  const done = manifest != null && found >= total;
  const bonus = view.bonus?.length ?? 0;
  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={manifest ? (done ? `Daily complete, all ${total} found.` : `Daily, ${found} of ${total} items found.`) : `Chapter ${view.chapter + 1}`}
      style={[styles.bar, { borderColor: colors.ink, backgroundColor: colors.surface }]}>
      <View style={[styles.barFill, { width: `${Math.round(pct * 100)}%`, backgroundColor: TierFill.N }]} />
      <Text style={[styles.barLabel, { color: colors.ink }]}>{manifest ? 'Daily' : `Ch ${view.chapter + 1}`}</Text>
      <Text variant="mono" style={[styles.barNext, { color: colors.ink }]}>
        {manifest ? (done ? (bonus > 0 ? `Complete · bonus ${view.bonusFound.length}/${bonus}` : 'Complete') : `${found}/${total} items found`) : `${view.found.length} found`} ›
      </Text>
    </Pressable>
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

/** Everything this run has had, newest first; tap one to pull it in pull mode. */
export function HistoryRow({
  view,
  items,
  pulling,
  colors,
  onOpen,
}: {
  view: CombineView;
  items: ReadonlyMap<string, CatalogItem>;
  pulling: boolean;
  colors: Palette;
  /** The whole strip opens the history sheet, as on the web (T-0394). */
  onOpen: () => void;
}) {
  // The web's Shelf in history mode: everything the run has had, newest first;
  // dealt-but-not-made tiles muted; the pull tally at the end.
  const ids = view.history.slice().reverse().filter((id) => items.has(id));
  const made = new Set(view.found);
  const empty = ids.length === 0;
  const pulls = `${view.pulls} pull${view.pulls === 1 ? '' : 's'}`;
  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={`History: ${ids.length} item${ids.length === 1 ? '' : 's'}, ${view.found.length} made, ${pulls} left. Open your history`}
      style={[
        styles.shelf,
        { borderColor: pulling ? colors.accent : colors.line, backgroundColor: empty ? colors.soft : 'transparent' },
      ]}>
      <View style={styles.shelfSlots}>
        {ids.slice(0, 14).map((id) => {
          const it = items.get(id)!;
          const n = view.madeCounts[id] ?? 1;
          const wasMade = made.has(id);
          return (
            <View key={id} style={!wasMade && styles.had}>
              <TileFace item={it} size={30} label={false} />
              {wasMade && n > 1 ? (
                <View style={[styles.slotBadge, { boxShadow: `0 0 0 1.5px ${colors.bg}` }]}>
                  <Text style={styles.slotBadgeText}>{n > 99 ? '99+' : `×${n}`}</Text>
                </View>
              ) : null}
            </View>
          );
        })}
        {empty
          ? [0, 1, 2, 3].map((i) => <View key={i} style={[styles.slotPh, { borderColor: colors.line }]} />)
          : <View style={[styles.slotPh, { borderColor: colors.line }]} />}
      </View>
      <View style={[styles.tally, { borderLeftColor: colors.line }]}>
        <Svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke={colors.muted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          <Path d="M4 4h16v6H4zM8 10v4h8v-4M12 14v6M9 17l3 3 3-3" />
        </Svg>
        <Text style={[styles.tallyText, { color: colors.muted }]}>{pulls}</Text>
        <Text style={[styles.tallyOpen, { color: colors.muted }]}>›</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  shelf: { flexDirection: 'row', alignItems: 'center', minHeight: 40, paddingVertical: 4, paddingHorizontal: 6, borderWidth: 1.5, borderRadius: 4, overflow: 'hidden' },
  shelfSlots: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 5, overflow: 'hidden', paddingVertical: 2 },
  had: { opacity: 0.55 },
  slotPh: { width: 30, height: 30, borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 3 },
  slotBadge: { position: 'absolute', right: -6, bottom: -6, minWidth: 17, height: 17, paddingHorizontal: 4, borderRadius: 9, backgroundColor: TileInk, alignItems: 'center', justifyContent: 'center' },
  slotBadgeText: { fontFamily: Fonts.monoMedium, fontSize: 10, lineHeight: 13, color: '#fff' },
  tally: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingLeft: 8, borderLeftWidth: 1.5 },
  tallyText: { fontFamily: Fonts.mono, fontSize: 12, letterSpacing: 0.5, textTransform: 'uppercase' },
  tallyOpen: { fontFamily: Fonts.mono, fontSize: 15, lineHeight: 17 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  score: { marginRight: 'auto' },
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
  tipWrap: { position: 'absolute', left: 0, right: 0, bottom: '100%', alignItems: 'center', zIndex: 20 },
  tip: { fontSize: 13, lineHeight: 17, maxWidth: '100%', paddingHorizontal: 10, paddingVertical: 4, borderWidth: 1.5, borderRadius: 4, overflow: 'hidden', textAlign: 'center' },
  missions: { flexDirection: 'row', gap: 4, height: 40 },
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
  missionText: { flex: 1, fontFamily: Fonts.bold, fontSize: 11, lineHeight: 13 },
  missionCount: { fontFamily: Fonts.mono, fontSize: 10 },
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
  barFill: { position: 'absolute', left: 0, top: 0, bottom: 0 },
  barLabel: { fontFamily: Fonts.bold, fontSize: 13 },
  barNext: { fontSize: 11 },
});
