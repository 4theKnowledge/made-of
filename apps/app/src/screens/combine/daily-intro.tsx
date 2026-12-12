import type { ReactElement } from 'react';
import { ScrollView, StyleSheet, View, type RefreshControlProps } from 'react-native';

import { Text } from '@/components/text';
import { Fonts, Spacing, type Palette } from '@/constants/theme';

import type { CatalogItem } from './api';

import { BottomArea, Button, TextButton } from '../link/parts';
import {
  DAILY_INTRO_PLAYED,
  DAILY_INTRO_SCORING,
  dailyIntroCells,
  dailyIntroGoal,
  dailyIntroKicker,
  dailyPlayedCells,
  dailyResultLine,
  type DailyIntroRecord,
  type DailyIntroResult,
  type IntroCell,
} from './core';
import { ManifestGrid } from './manifest';

/**
 * The Combine daily's intro (T-0582), in the Link start card's pattern
 * (link-screen.tsx `StartCard`): it takes the whole game area, the kicker,
 * a large headline and one muted line, then the main action large in the
 * bottom area with text buttons under it.
 *
 * Before Start: the day's number and date, the goal ("Find the 8 core
 * items"), how it's scored, and, signed in, the streak and yesterday's
 * result, then today's core items and the ★ bonus row (T-0640, replacing
 * C60's counts only: the daily ranks on turns, which only count after
 * Start, so seeing the list first gives nothing away; the recipes never
 * leave the server). The tiles aren't tappable until Start. Once today is done: the result, Share and Play
 * endless instead of Start. Copy comes from packages/core/combine/daily-intro,
 * which the web's start sheet uses too.
 */
export function DailyIntroCard({
  day,
  coreSize,
  record,
  played,
  colors: c,
  refreshControl,
  onStart,
  onNotReady,
  onHelp,
  onTutorial,
  manifest,
  bonus,
  items,
  onShare,
  onEndless,
}: {
  day: string;
  /** The core list's size: a count, never the items. */
  coreSize: number;
  record: DailyIntroRecord | null;
  /** Today's result once it's done (this device or the server); null before Start. */
  played: DailyIntroResult | 'done' | null;
  colors: Palette;
  refreshControl?: ReactElement<RefreshControlProps>;
  onStart: () => void;
  onNotReady: () => void;
  onHelp: () => void;
  /** Play the guided tutorial instead (T-0640). */
  onTutorial?: () => void;
  /** Today's core and bonus items, shown before Start (T-0640). */
  manifest?: string[];
  bonus?: string[];
  items?: ReadonlyMap<string, CatalogItem>;
  onShare: () => void;
  onEndless: () => void;
}) {
  const done = played != null;
  const result = played === 'done' ? null : played;
  const cells = result ? dailyPlayedCells(result) : !done && record ? dailyIntroCells(record) : null;
  return (
    <View style={styles.fill} testID={done ? 'combine-played' : 'combine-daily-start'}>
      <ScrollView contentContainerStyle={styles.body} contentInsetAdjustmentBehavior="never" refreshControl={refreshControl}>
        <Text variant="kicker">{dailyIntroKicker(day)}</Text>
        <Text style={[styles.big, { color: c.ink }]} accessibilityRole="header">
          {done ? DAILY_INTRO_PLAYED : dailyIntroGoal(coreSize)}
        </Text>
        <Text variant="muted" style={styles.line}>
          {done ? `${result ? `${dailyResultLine(result)} ` : ''}A new one opens at midnight.` : DAILY_INTRO_SCORING}
        </Text>
        {!done && items && manifest && manifest.length > 0 ? (
          <View style={styles.list}>
            <ManifestGrid ids={manifest} found={[]} items={items} colors={c} />
            {bonus && bonus.length > 0 ? (
              <>
                <Text variant="muted" style={styles.bonusLabel}>
                  Bonus · optional, harder, just for the stars
                </Text>
                <ManifestGrid ids={bonus} found={[]} items={items} colors={c} bonus />
              </>
            ) : null}
          </View>
        ) : null}
        {cells ? <Cells cells={cells} colors={c} /> : null}
      </ScrollView>
      <BottomArea>
        {done ? (
          <>
            <Button label="Play endless" primary size="lg" onPress={onEndless} />
            {result ? (
              <View style={styles.links}>
                <TextButton label="Share" onPress={onShare} />
              </View>
            ) : null}
          </>
        ) : (
          <>
            <View testID="combine-daily-go">
              <Button label="Start" primary size="lg" onPress={onStart} />
            </View>
            <View style={styles.links}>
              <TextButton label="How to play" onPress={onHelp} />
              {onTutorial ? <TextButton label="Tutorial" onPress={onTutorial} /> : null}
              <TextButton label="Not ready" onPress={onNotReady} />
            </View>
          </>
        )}
      </BottomArea>
    </View>
  );
}

/** The web's `.cb3`: three boxed cells, as Link's result card draws them. */
function Cells({ cells, colors: c }: { cells: IntroCell[]; colors: Palette }) {
  return (
    <View style={styles.three}>
      {cells.map((cell) => (
        <View key={cell.label} style={[styles.cell, { borderColor: c.ink, backgroundColor: c.surface }]} accessible accessibilityLabel={`${cell.big} ${cell.label}`}>
          <Text numberOfLines={1} style={[styles.cellBig, { color: c.ink }]}>
            {cell.big}
          </Text>
          <Text numberOfLines={1} style={{ fontSize: 11.5, color: c.ink }}>
            {cell.label}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // The Link start card's body: centred in the space above the bottom area.
  body: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: Spacing.five, paddingVertical: Spacing.four, gap: Spacing.four },
  big: { fontFamily: Fonts.heavy, fontSize: 30, lineHeight: 34 },
  line: { fontSize: 15, lineHeight: 22 },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: Spacing.five, rowGap: Spacing.two },
  list: { gap: Spacing.two },
  bonusLabel: { fontSize: 13, lineHeight: 18 },
  three: { flexDirection: 'row', gap: 8, alignSelf: 'stretch' },
  cell: { flex: 1, minWidth: 0, alignItems: 'center', paddingVertical: 8, paddingHorizontal: 4, borderWidth: 1.5, borderRadius: 3 },
  cellBig: { fontFamily: Fonts.monoMedium, fontSize: 20, lineHeight: 26 },
});
