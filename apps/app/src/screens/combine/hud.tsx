import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Text } from '@/components/text';
import { Fonts, TierFill, TileInk, type Palette } from '@/constants/theme';

import type { CatalogItem, CombineView, HintResult, Preview } from './api';
import { cap, MISSIONS_PER_LEVEL, missionLabel, missionReward, shortDay, START_LIVES, turnsLeft, URGENT_TURNS } from './format';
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
}: {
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
        <View style={styles.score} accessible accessibilityLabel={`Score ${view.score}, best ${shownBest}`} testID="combine-score">
          <Text style={[styles.big, { color: colors.ink }]}>{view.score.toLocaleString('en')}</Text>
          <Text variant="muted" style={styles.small}>
            best {shownBest.toLocaleString('en')}
          </Text>
        </View>
      )}
      <Pressable
        onPress={onMode}
        accessibilityRole="button"
        accessibilityLabel={`Mode: ${daily ? `Daily, ${view.daily}` : `Endless, ${themeName}`}. Change`}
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
          {daily ? 'Daily' : themeName}
        </Text>
        {daily && view.daily ? (
          <Text variant="mono" style={[styles.day, { color: colors.accent }]}>
            {shortDay(view.daily).toUpperCase()}
          </Text>
        ) : null}
        <Text style={{ color: colors.muted, fontSize: 12 }}>▾</Text>
      </Pressable>
      <Pressable
        onPress={onMore}
        accessibilityRole="button"
        accessibilityLabel="More"
        style={({ pressed }) => [styles.more, { borderColor: colors.ink, backgroundColor: pressed ? colors.soft : colors.surface }]}>
        <Text style={[styles.moreText, { color: colors.ink }]}>•••</Text>
      </Pressable>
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
}: {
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
  return (
    <Text
      accessibilityLiveRegion="polite"
      aria-live="polite"
      numberOfLines={2}
      style={[styles.tip, { color: notice ? colors.ink : colors.muted, fontFamily: notice ? Fonts.medium : Fonts.body }]}>
      {tip}
    </Text>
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
  onPull,
  onInfo,
}: {
  view: CombineView;
  items: ReadonlyMap<string, CatalogItem>;
  pulling: boolean;
  colors: Palette;
  onPull: (id: string) => void;
  /** Tap a history chip (not pulling): its detail card, as on the web. */
  onInfo: (id: string) => void;
}) {
  const ids = view.history.slice().reverse().filter((id) => items.has(id));
  if (ids.length === 0) return <View style={styles.historyEmpty} />;
  return (
    <ScrollView
      horizontal
      contentInsetAdjustmentBehavior="never"
      showsHorizontalScrollIndicator={false}
      style={styles.historyScroll}
      contentContainerStyle={styles.history}
      accessibilityLabel={`History: ${ids.length} things this run`}>
      {ids.map((id) => {
        const it = items.get(id)!;
        const n = view.madeCounts[id] ?? 0;
        return (
          <Pressable
            key={id}
            onPress={() => (pulling ? onPull(id) : onInfo(id))}
            accessibilityRole="button"
            accessibilityLabel={`${cap(it.name)}${n ? `, made ${n}` : ''}${pulling ? '. Pull into hold' : ''}`}
            accessibilityHint={pulling ? undefined : 'Shows what it’s made of'}
            style={[
              styles.chipItem,
              { borderColor: pulling ? colors.accent : colors.line, backgroundColor: colors.surface },
            ]}>
            <View style={[styles.dot, { backgroundColor: TierFill[it.tier] }]} />
            <Text numberOfLines={1} style={[styles.chipItemText, { color: colors.ink }]}>
              {cap(it.name)}
            </Text>
            {n > 1 ? <Text style={[styles.chipCount, { color: colors.muted }]}>×{n > 9 ? '9+' : n}</Text> : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** The hint's words: what to use, and what it makes. */
export function HintBanner({
  hint,
  items,
  colors,
  onDismiss,
}: {
  hint: HintResult;
  items: ReadonlyMap<string, CatalogItem>;
  colors: Palette;
  onDismiss: () => void;
}) {
  const name = (id?: string) => (id ? cap(items.get(id)?.name ?? 'something') : 'something');
  const text = hint.using
    ? `Hint: use ${name(hint.using).toLowerCase()} with the outlined tiles to make ${name(hint.out).toLowerCase()}.`
    : `Hint: ${name(hint.out)} is made from ${hint.recipe.map((r) => name(r).toLowerCase()).join(' + ')}.`;
  return (
    <Pressable
      onPress={onDismiss}
      accessibilityRole="button"
      accessibilityLabel={`${text} Dismiss`}
      accessibilityLiveRegion="polite"
      style={[styles.hint, { borderColor: colors.accent, backgroundColor: colors.surface }]}>
      <Text style={{ flex: 1, fontSize: 13, lineHeight: 17, color: colors.ink }}>{text}</Text>
      <Text style={{ color: colors.muted, fontSize: 16 }}>×</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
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
  tip: { fontSize: 13, lineHeight: 17, minHeight: 34 },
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
  history: { gap: 6, alignItems: 'center' },
  historyScroll: { flexGrow: 0, flexShrink: 0 },
  historyEmpty: { height: 30 },
  chipItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 30,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderRadius: 999,
  },
  dot: { width: 11, height: 11, borderRadius: 3, borderWidth: 1, borderColor: TileInk },
  chipItemText: { fontFamily: Fonts.medium, fontSize: 12, maxWidth: 120 },
  chipCount: { fontFamily: Fonts.mono, fontSize: 11 },
  hint: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1.5, borderRadius: 6, padding: 8 },
});
