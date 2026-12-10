import { router, Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, Text as RNText, ScrollView, StyleSheet, View } from 'react-native';

import { LoadState } from '@/components/load-state';
import { SafeArea } from '@/components/safe-area';
import { Segmented } from '@/components/segmented';
import { Text } from '@/components/text';
import { Fonts, MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { deviceStore } from '@/lib/device-store';
import { clearNowPlaying } from '@/lib/now-playing';
import { useFetch } from '@/lib/use-fetch';

import { linkApi, type BoardPuzzle } from './api';
import { Bowtie } from './bowtie';
import { cap, FREE_PUZZLE_KEY, type LinkMode, localDayKey } from './game';
import { FreePlayPicker } from './free-play';
import { HelpSheet } from './help-sheet';
import { LinkButton } from './parts';
import { PuzzleBar } from './puzzle-bar';
import { ResultSheet } from './result-sheet';
import { storageKey, useLinkGame } from './use-link-game';
import { WayChain } from './way';

const MODES = [
  { value: 'daily', label: 'Daily' },
  { value: 'free', label: 'Free play' },
] as const;

/**
 * Link (T-0542), with the web /link page's composition at phone width
 * (D12): the puzzle bar (sticky), the results row once solved, the route
 * so far, then the board. The result is a bottom sheet.
 *
 * Daily and Free play sit behind a segmented switch, in place of the web's
 * mode dialog. The route's `mode` param picks one (`/link?mode=free`), and
 * the switch updates it. Each mode mounts the first time it's shown and
 * then stays mounted (hidden), so switching keeps both boards as they are;
 * both also save to this device.
 */
export function LinkScreen({ mode }: { mode: LinkMode }) {
  const c = useTheme();
  const [mounted, setMounted] = useState<readonly LinkMode[]>([mode]);
  if (!mounted.includes(mode)) setMounted([...mounted, mode]);
  const choose = (m: LinkMode) => router.setParams({ mode: m });

  return (
    <SafeArea style={{ backgroundColor: c.bg }}>
      <Stack.Screen options={{ title: 'Link' }} />
      <View style={styles.modeBar}>
        <View style={styles.column}>
          <Segmented options={MODES} value={mode} onChange={choose} label="Link mode" />
        </View>
      </View>
      {mounted.includes('daily') ? (
        <View style={[styles.fill, mode !== 'daily' && styles.hidden]}>
          <DailyLink />
        </View>
      ) : null}
      {mounted.includes('free') ? (
        <View style={[styles.fill, mode !== 'free' && styles.hidden]}>
          <FreeLink onDaily={() => choose('daily')} />
        </View>
      ) : null}
    </SafeArea>
  );
}

/** Today's daily. */
function DailyLink() {
  // The player's own day (local-midnight dailies, T-0470).
  const [day] = useState(localDayKey);
  const fetched = useFetch(() => linkApi.daily(day), [day]);
  const puzzle = useMemo<BoardPuzzle | null>(() => (fetched.data ? { ...fetched.data, free: false } : null), [fetched.data]);
  // Keyed by day so a new day starts a fresh board.
  return puzzle ? (
    <Game key={puzzle.date} puzzle={puzzle} />
  ) : (
    <View style={[styles.fill, styles.center]}>
      <LoadState {...fetched} />
    </View>
  );
}

/** The free play pair saved on this device, if there is one. */
function savedFreePuzzle(): BoardPuzzle | null {
  try {
    const p = JSON.parse(deviceStore.get(FREE_PUZZLE_KEY) || 'null') as BoardPuzzle | null;
    return p?.free && p.start?.code && p.goal?.code && typeof p.par === 'number' ? p : null;
  } catch {
    return null;
  }
}

/** Free play: pick a pair, then the same board as the daily, unrecorded. */
function FreeLink({ onDaily }: { onDaily: () => void }) {
  const [puzzle, setPuzzle] = useState(savedFreePuzzle);
  const start = (p: BoardPuzzle) => {
    deviceStore.set(FREE_PUZZLE_KEY, JSON.stringify(p));
    setPuzzle(p);
  };
  // New game drops the pair and its board, so picking it again starts fresh.
  const newGame = () => {
    if (puzzle) {
      deviceStore.set(storageKey(puzzle), '');
      clearNowPlaying('link', storageKey(puzzle));
    }
    deviceStore.set(FREE_PUZZLE_KEY, '');
    setPuzzle(null);
  };
  return puzzle ? (
    <Game key={storageKey(puzzle)} puzzle={puzzle} onNewGame={newGame} onDaily={onDaily} />
  ) : (
    <FreePlayPicker onStart={start} />
  );
}

function Game({ puzzle, onNewGame, onDaily }: { puzzle: BoardPuzzle; onNewGame?: () => void; onDaily?: () => void }) {
  const c = useTheme();
  const g = useLinkGame(puzzle);
  const [helpOpen, setHelpOpen] = useState(false);
  const { game, board } = g;
  const solved = game.done && !game.gaveUp;

  return (
    <View style={styles.fill}>
      <ScrollView contentContainerStyle={styles.content} stickyHeaderIndices={[0]} contentInsetAdjustmentBehavior="never">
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
          {game.done || onNewGame ? (
            <View style={styles.resultsRow}>
              {game.done ? <LinkButton label="Results" onPress={g.openResult} primary /> : null}
              {solved ? <LinkButton label="Share" onPress={() => void g.share()} /> : null}
              {/* Free play: the web's "Pick a new pair", always to hand. */}
              {onNewGame ? <LinkButton label="New game" onPress={onNewGame} disabled={g.busy} /> : null}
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
        onNewGame={onNewGame}
        onDaily={onDaily}
      />
      <HelpSheet open={helpOpen} onClose={() => setHelpOpen(false)} puzzle={puzzle} />
    </View>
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
  hidden: { display: 'none' },
  center: { alignItems: 'center', justifyContent: 'center', padding: Spacing.four },
  modeBar: { paddingHorizontal: Spacing.four, paddingTop: Spacing.three },
  content: { paddingBottom: Spacing.six },
  sticky: { paddingHorizontal: Spacing.four, paddingTop: Spacing.three, paddingBottom: Spacing.two, alignItems: 'center' },
  column: { width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
  body: { paddingHorizontal: Spacing.four, paddingTop: Spacing.two, gap: Spacing.four },
  resultsRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  trail: { fontFamily: Fonts.mono, fontSize: 12.5, lineHeight: 18 },
  panel: { borderWidth: 1.5, borderRadius: 6, padding: Spacing.four, gap: Spacing.three },
});
