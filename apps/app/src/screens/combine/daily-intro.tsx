import type { ReactElement } from 'react';
import { ScrollView, StyleSheet, View, type RefreshControlProps } from 'react-native';

import { Text } from '@/components/text';
import { Fonts, Spacing, type Palette } from '@/constants/theme';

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

/**
 * The Combine daily's intro (T-0582), in the Link start card's pattern
 * (link-screen.tsx `StartCard`): it takes the whole game area, the kicker,
 * a large headline and one muted line, then the main action large in the
 * bottom area with text buttons under it.
 *
 * Before Start: the day's number and date, the goal ("Find the 8 core
 * items"), how it's scored, and, signed in, the streak and yesterday's
 * result. Never the core or bonus items, or a hint of them: those show on
 * the board after Start. Once today is done: the result, Share and Play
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
  links: { flexDirection: 'row', justifyContent: 'center', gap: Spacing.five },
  three: { flexDirection: 'row', gap: 8, alignSelf: 'stretch' },
  cell: { flex: 1, minWidth: 0, alignItems: 'center', paddingVertical: 8, paddingHorizontal: 4, borderWidth: 1.5, borderRadius: 3 },
  cellBig: { fontFamily: Fonts.monoMedium, fontSize: 20, lineHeight: 26 },
});
