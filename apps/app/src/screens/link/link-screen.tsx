import { Stack } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, Text as RNText, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { LoadState } from '@/components/load-state';
import { Text } from '@/components/text';
import { Fonts, MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useFetch } from '@/lib/use-fetch';

import { linkApi, type LinkPuzzle } from './api';
import { Bowtie } from './bowtie';
import { cap, localDayKey } from './game';
import { HelpSheet } from './help-sheet';
import { LinkButton } from './parts';
import { PuzzleBar } from './puzzle-bar';
import { ResultSheet } from './result-sheet';
import { useLinkGame } from './use-link-game';
import { WayChain } from './way';

/**
 * Today's Link daily (T-0542), with the web /link page's composition at
 * phone width (D12): the puzzle bar (sticky), the results row once solved,
 * the route so far, then the board. The result is a bottom sheet.
 */
export function LinkScreen() {
  // The player's own day (local-midnight dailies, T-0470).
  const [day] = useState(localDayKey);
  const puzzle = useFetch(() => linkApi.daily(day), [day]);
  const c = useTheme();
  return (
    <>
      <Stack.Screen options={{ title: 'Link' }} />
      {puzzle.data ? (
        // Keyed by day so a new day starts a fresh board.
        <Game key={puzzle.data.date} puzzle={puzzle.data} />
      ) : (
        <View style={[styles.fill, styles.center, { backgroundColor: c.bg }]}>
          <LoadState {...puzzle} />
        </View>
      )}
    </>
  );
}

function Game({ puzzle }: { puzzle: LinkPuzzle }) {
  const c = useTheme();
  const g = useLinkGame(puzzle);
  const [helpOpen, setHelpOpen] = useState(false);
  const { game, board } = g;
  const solved = game.done && !game.gaveUp;

  return (
    <SafeAreaView edges={['left', 'right', 'bottom']} style={[styles.fill, { backgroundColor: c.bg }]}>
      <ScrollView contentContainerStyle={styles.content} stickyHeaderIndices={[0]}>
        <View style={[styles.sticky, { backgroundColor: c.bg }]}>
          <View style={styles.column}>
            <PuzzleBar
              puzzle={puzzle}
              moves={g.moves}
              hints={g.hints}
              deltas={game.deltas}
              done={game.done}
              busy={g.busy}
              canUndo={game.path.length > 1}
              hintMsg={g.hintMsg}
              errMsg={g.errMsg}
              onHint={() => void g.hint()}
              onUndo={() => void g.undo()}
              onGiveUp={g.giveUp}
              onDismissErr={g.dismissErr}
              onHelp={() => setHelpOpen(true)}
            />
          </View>
        </View>

        <View style={[styles.column, styles.body]}>
          {game.done ? (
            <View style={styles.resultsRow}>
              <LinkButton label="Results" onPress={g.openResult} primary />
              {solved ? <LinkButton label="Share" onPress={() => void g.share()} /> : null}
              {g.shareStatus && !g.resultOpen ? <Text variant="muted">{g.shareStatus}</Text> : null}
            </View>
          ) : null}

          <Trail steps={game.path} />

          {board ? (
            <Bowtie
              key={board.view.item.code}
              view={board.view}
              markers={{ goalCode: puzzle.goal.code, closed: board.closed, hintCode: game.lastHintCode }}
              disabled={g.busy || game.done}
              onMove={(code) => void g.move(code)}
            />
          ) : g.boardError ? (
            <View style={{ gap: 6 }}>
              <Text variant="muted">{g.boardError}</Text>
              <Pressable onPress={g.retryBoard} accessibilityRole="button">
                <Text variant="link">Try again</Text>
              </Pressable>
            </View>
          ) : (
            <ActivityIndicator color={c.ink} style={{ padding: 24 }} />
          )}

          {game.gaveUp && g.way && g.way.length > 0 ? (
            <View style={[styles.panel, { borderColor: c.ink, backgroundColor: c.surface }]}>
              <Text variant="heading">
                One shortest way from {cap(puzzle.start.name)} to {puzzle.goal.name}
              </Text>
              <WayChain steps={g.way} />
            </View>
          ) : null}
        </View>
      </ScrollView>

      <ResultSheet
        open={g.resultOpen}
        onClose={g.closeResult}
        puzzle={puzzle}
        moves={g.moves}
        hints={g.hints}
        deltas={game.deltas}
        gaveUp={game.gaveUp}
        way={g.way}
        serverResult={g.serverResult}
        finish={g.finish}
        onShare={() => void g.share()}
        shareStatus={g.shareStatus}
      />
      <HelpSheet open={helpOpen} onClose={() => setHelpOpen(false)} puzzle={puzzle} />
    </SafeAreaView>
  );
}

/** The route so far: "Flax fibre › linen › …", the current step in ink. */
function Trail({ steps }: { steps: { code: string; name: string }[] }) {
  const c = useTheme();
  return (
    <Text accessibilityLabel={`Your path: ${steps.map((s) => s.name).join(', ')}`} style={[styles.trail, { color: c.muted }]}>
      {steps.map((s, i) => (
        // Plain RN Text so the spans inherit the trail's mono style.
        <RNText key={`${s.code}-${i}`} style={i === steps.length - 1 ? { color: c.ink, fontFamily: Fonts.monoMedium } : undefined}>
          {i > 0 ? ' › ' : ''}
          {cap(s.name)}
        </RNText>
      ))}
    </Text>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center', padding: Spacing.four },
  content: { paddingBottom: Spacing.six },
  sticky: { paddingHorizontal: Spacing.four, paddingTop: Spacing.three, paddingBottom: Spacing.two, alignItems: 'center' },
  column: { width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
  body: { paddingHorizontal: Spacing.four, paddingTop: Spacing.two, gap: Spacing.four },
  resultsRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  trail: { fontFamily: Fonts.mono, fontSize: 12.5, lineHeight: 18 },
  panel: { borderWidth: 1.5, borderRadius: 6, padding: Spacing.four, gap: Spacing.three },
});
