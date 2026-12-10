import { router, Stack } from 'expo-router';
import { createContext, use, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { ActivityIndicator, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View, type RefreshControlProps } from 'react-native';

import { ItemTile } from '@/components/item-tile';
import { LoadState } from '@/components/load-state';
import { SafeArea } from '@/components/safe-area';
import { NowPlayingHeaderChip } from '@/components/now-playing-bar';
import { Text } from '@/components/text';
import { Border, Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api } from '@/lib/api';
import { deviceStore } from '@/lib/device-store';
import { haptic } from '@/lib/haptics';
import { clearNowPlaying } from '@/lib/now-playing';
import { useSession } from '@/lib/session';
import { openSignIn } from '@/lib/sign-in';
import { useFetch } from '@/lib/use-fetch';

import { linkApi, type BoardPuzzle, type ItemCard } from './api';
import { Board } from './board';
import { FreePlayPicker } from './free-play';
import {
  cap,
  FREE_PUZZLE_KEY,
  formatCountdown,
  formatDuration,
  type LinkMode,
  localDayKey,
  msUntilLocalMidnight,
  verdict,
} from './game';
import { HelpSheet } from './help-sheet';
import { ModeTitle } from './mode-title';
import { BottomArea, Button, ICONS, IconButton, type LinkGame, RouteText, Squares, TextButton } from './parts';
import { type FinishState, storageKey, useLinkGame } from './use-link-game';
import { WayChain } from './way';

/**
 * Link (T-0542, redesigned in T-0555). Three states, one at a time:
 * - a start card: the pair, par, one line of how to play, and Play in the
 *   bottom third (the game starts on Play);
 * - the board (board.tsx): goal and score on top, what the current item
 *   takes above it, what it leads to below, feedback and actions at the
 *   bottom, above the tab bar;
 * - a result card once it's solved or given up, also what an already
 *   played daily opens on.
 *
 * Daily and Free play sit behind a segmented switch on the start and
 * result cards (not over the board, which needs the height). The route's
 * `mode` param picks one (`/link?mode=free`). Each mode mounts the first
 * time it's shown and then stays mounted (hidden), so switching keeps both
 * games as they are; both also save to this device.
 */
export function LinkScreen({ mode }: { mode: LinkMode }) {
  const c = useTheme();
  const [mounted, setMounted] = useState<readonly LinkMode[]>([mode]);
  if (!mounted.includes(mode)) setMounted([...mounted, mode]);
  const choose = (m: LinkMode) => {
    if (m !== mode) haptic('move');
    router.setParams({ mode: m });
  };
  const [dailyNumber, setDailyNumber] = useState<number | null>(null);
  const [help, setHelp] = useState(false);
  // Free play's "Pick a new pair", while a pair is in play (the web's mode dialog).
  const [newPair, setNewPair] = useState<{ run: () => void } | null>(null);
  const title = mode === 'free' ? 'Free play' : dailyNumber ? `Daily Link #${dailyNumber}` : 'Daily Link';

  return (
    <SafeArea style={{ backgroundColor: c.bg }}>
      {/* D20 (T-0561): the header holds the controls. Back · the mode as a
          native drop-down title · the other game's switch chip, then help. */}
      <Stack.Screen
        options={{
          title,
          headerTitle: () => <ModeTitle title={title} mode={mode} onChange={choose} onNewPair={newPair?.run} />,
          headerRight: () => (
            <View style={styles.headerRight}>
              <NowPlayingHeaderChip exclude="link" compact />
              <IconButton label="How to play" onPress={() => setHelp(true)} icon={ICONS.help} />
            </View>
          ),
        }}
      />
      {(['daily', 'free'] as const).map((m) =>
        mounted.includes(m) ? (
          <HelpContext key={m} value={{ open: help && mode === m, show: () => setHelp(true), hide: () => setHelp(false) }}>
            <View style={[styles.fill, mode !== m && styles.hidden]}>
              {m === 'daily' ? <DailyLink onNumber={setDailyNumber} /> : <FreeLink onDaily={() => choose('daily')} onPair={setNewPair} />}
            </View>
          </HelpContext>
        ) : null,
      )}
    </SafeArea>
  );
}

/** How to play, opened from the header's ? (or the start card), shown by the visible mode. */
const HelpContext = createContext({ open: false, show: () => {}, hide: () => {} });

/** Today's daily. */
function DailyLink({ onNumber }: { onNumber: (n: number) => void }) {
  // The player's own day (local-midnight dailies, T-0470).
  const [day, setDay] = useState(localDayKey);
  const fetched = useFetch(() => linkApi.daily(day), [day]);
  const puzzle = useMemo<BoardPuzzle | null>(() => (fetched.data ? { ...fetched.data, free: false } : null), [fetched.data]);
  // Pulling re-reads today's puzzle; past local midnight, that's the new day's.
  const refetch = () => {
    setDay(localDayKey());
    fetched.retry();
  };
  const pull = usePull(refetch);
  const number = puzzle?.number;
  useEffect(() => {
    if (number) onNumber(number);
  }, [number, onNumber]);
  // Keyed by day so a new day starts a fresh board.
  return puzzle ? (
    <Game key={puzzle.date} puzzle={puzzle} onRefetch={refetch} />
  ) : (
    <PullScroll pull={pull}>
      <View style={[styles.fill, styles.center]}>
        <LoadState {...fetched} />
      </View>
    </PullScroll>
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

/** How to play while no pair is picked yet: the steps, without a puzzle. */
function PickerHelp() {
  const help = use(HelpContext);
  return <HelpSheet open={help.open} onClose={help.hide} />;
}

/** Free play: pick a pair, then the same start card and board as the daily, unrecorded. */
function FreeLink({ onDaily, onPair }: { onDaily: () => void; onPair: (p: { run: () => void } | null) => void }) {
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
  // The header menu's "Pick a new pair" while a pair is in play.
  const hasPair = !!puzzle;
  const newGameRef = useRef(newGame);
  useEffect(() => {
    newGameRef.current = newGame;
  });
  useEffect(() => {
    onPair(hasPair ? { run: () => newGameRef.current() } : null);
  }, [hasPair, onPair]);
  useEffect(() => () => onPair(null), [onPair]);
  // Nothing to fetch before a pair is picked: pulling re-reads the saved pair.
  const pull = usePull(() => setPuzzle(savedFreePuzzle()));
  return puzzle ? (
    <Game key={storageKey(puzzle)} puzzle={puzzle} onNewGame={newGame} onDaily={onDaily} />
  ) : (
    <>
      <FreePlayPicker onStart={start} refreshControl={pull} />
      <PickerHelp />
    </>
  );
}

function Game({
  puzzle,
  onNewGame,
  onDaily,
  onRefetch,
}: {
  puzzle: BoardPuzzle;
  onNewGame?: () => void;
  onDaily?: () => void;
  /** Daily: fetch today's puzzle again. */
  onRefetch?: () => void;
}) {
  const g = useLinkGame(puzzle);
  // Pull to refresh (T-0558) on every state: today's puzzle, the board and
  // the server's saved result. It never resets the game.
  const pull = usePull(() => {
    onRefetch?.();
    return g.refresh();
  });
  const help = use(HelpContext);
  // A game already under way (back from another tab, or the now-playing
  // bar) skips the start card; a finished one shows its result.
  const [playing, setPlaying] = useState(() => g.game.moveCount > 0 || g.game.path.length > 1 || g.game.hintCodes.length > 0);

  let body: ReactNode;
  if (g.game.done)
    body = <ResultCard g={g} puzzle={puzzle} onNewGame={onNewGame} onDaily={onDaily} pull={pull} />;
  else if (!playing)
    body = (
      <StartCard
        puzzle={puzzle}
       
        onPlay={() => setPlaying(true)}
        onHelp={help.show}
        onNewGame={onNewGame}
        pull={pull}
      />
    );
  else if (g.board)
    // The board is a fixed screen; an outer scroll that never scrolls on its
    // own carries the pull. Its rows still swipe sideways.
    body = (
      <PullScroll pull={pull}>
        <Board g={g} puzzle={puzzle} />
      </PullScroll>
    );
  else if (g.boardError)
    body = (
      <PullScroll pull={pull}>
        <View style={[styles.fill, styles.center, { gap: Spacing.three }]}>
          <Text variant="muted">{g.boardError}</Text>
          <Pressable onPress={g.retryBoard} accessibilityRole="button" hitSlop={8}>
            <Text variant="link">Try again</Text>
          </Pressable>
          {/* A saved free play pair the server no longer starts (a closed hub). */}
          {onNewGame ? <TextButton label="Pick another pair" onPress={onNewGame} /> : null}
        </View>
      </PullScroll>
    );
  else body = <ActivityIndicator style={{ padding: Spacing.six }} />;

  return (
    <View style={styles.fill}>
      {body}
      <HelpSheet open={help.open} onClose={help.hide} puzzle={puzzle} />
    </View>
  );
}

/* ---------------- Pull to refresh ---------------- */

type Pull = ReactElement<RefreshControlProps>;

/**
 * A pull-to-refresh control (native; a no-op on web) for `run`, with the
 * spinner up until it settles and a light tap as it starts.
 */
function usePull(run: () => unknown): Pull {
  const c = useTheme();
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = () => {
    haptic('move');
    setRefreshing(true);
    Promise.resolve()
      .then(run)
      .catch(() => {})
      .finally(() => setRefreshing(false));
  };
  return (
    <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={c.muted} colors={[c.accent]} progressBackgroundColor={c.surface} />
  );
}

/** A full-height vertical scroll that only scrolls to pull: for fixed screens. */
function PullScroll({ pull, children }: { pull: Pull; children: ReactNode }) {
  return (
    <ScrollView
      contentContainerStyle={styles.grow}
      contentInsetAdjustmentBehavior="never"
      alwaysBounceVertical
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      refreshControl={pull}>
      {children}
    </ScrollView>
  );
}

/* ---------------- Start card ---------------- */

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return `${DAYS[new Date(y, m - 1, d).getDay()]} ${d} ${MONTHS[m - 1]}`;
};

function StartCard({
  puzzle,
  onPlay,
  onHelp,
  onNewGame,
  pull,
}: {
  puzzle: BoardPuzzle;
  onPlay: () => void;
  onHelp: () => void;
  onNewGame?: () => void;
  pull: Pull;
}) {
  const c = useTheme();
  return (
    <View style={styles.fill}>
      <ScrollView contentContainerStyle={styles.startBody} contentInsetAdjustmentBehavior="never" refreshControl={pull}>
        <Text variant="kicker">
          {puzzle.free ? 'Free play' : `Link #${puzzle.number} · ${shortDate(puzzle.date)}`}
        </Text>
        <View style={{ gap: Spacing.two, alignSelf: 'stretch' }}>
          <EndPoint label="Start" item={puzzle.start} />
          <View style={styles.connector}>
            <View style={styles.rail}>
              <View style={[styles.dash, { borderColor: c.line }]} />
            </View>
            <View style={[styles.parPill, { borderColor: c.ink, backgroundColor: c.surface }]}>
              <Text style={{ fontFamily: Fonts.bold, fontSize: 15, color: c.ink }}>par {puzzle.par}</Text>
            </View>
          </View>
          <EndPoint label="Goal" item={puzzle.goal} />
        </View>
        <Text variant="muted" style={{ fontSize: 15, lineHeight: 22 }}>
          Move one link at a time, upstream or downstream, until you reach {puzzle.goal.name}. Busy hubs like water and steel, and
          the elements, are closed.
        </Text>
      </ScrollView>
      <BottomArea>
        <Button label="Play" primary size="lg" onPress={onPlay} />
        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: Spacing.five }}>
          <TextButton label="How to play" onPress={onHelp} />
          {onNewGame ? <TextButton label="Pick another pair" onPress={onNewGame} /> : null}
        </View>
      </BottomArea>
    </View>
  );
}

function EndPoint({ label, item }: { label: string; item: ItemCard }) {
  return (
    <View style={styles.endPoint}>
      <ItemTile name={item.name} tier={item.tier} symbol={item.symbol} kind={item.kind} size="md" />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="mono" style={{ fontSize: 11, letterSpacing: 1, textTransform: 'uppercase' }}>
          {label}
        </Text>
        <Text style={{ fontFamily: Fonts.heavy, fontSize: 24, lineHeight: 28 }} numberOfLines={2}>
          {cap(item.name)}
        </Text>
      </View>
    </View>
  );
}

/* ---------------- Result card (finished, or already played today) ---------------- */

/** Combine's daily, from Link's result: the web's "Play Combine’s daily". */
const playCombineDaily = () => router.push({ pathname: '/combine', params: { mode: 'daily' } });

/**
 * The web's LinkResultSheet, as the screen's own state (layout C, C1): the
 * kicker, the verdict, the route line, the rank row, three stat cells, the
 * squares and the next-daily countdown, in the web's order and copy. A
 * give-up shows the web's way panel instead ("One shortest way from …").
 * The app adds the route taken (or the way) under the squares, since there
 * is no board behind the card to show the trail.
 */
function ResultCard({
  g,
  puzzle,
  onNewGame,
  onDaily,
  pull,
}: {
  g: LinkGame;
  puzzle: BoardPuzzle;
  onNewGame?: () => void;
  onDaily?: () => void;
  pull: Pull;
}) {
  const c = useTheme();
  const gaveUp = g.game.gaveUp;
  // A daily solved on another device has no route on this one.
  const route = g.game.path.length > 1 && g.game.path[g.game.path.length - 1].code === puzzle.goal.code ? g.game.path : null;
  return (
    <View style={styles.fill} testID="link-result" accessibilityLabel="Link result">
      <ScrollView contentContainerStyle={styles.resultBody} contentInsetAdjustmentBehavior="never" refreshControl={pull}>
        <Text variant="kicker" style={styles.centre}>
          {puzzle.free ? 'Link · Free play' : `Daily Link #${puzzle.number} · ${puzzle.date}`}
        </Text>
        <Text style={[styles.big, { color: c.ink }]} accessibilityRole="header">
          {gaveUp ? `One shortest way from ${cap(puzzle.start.name)} to ${puzzle.goal.name}` : verdict(g.moves, puzzle.par, g.hints)}
        </Text>
        {gaveUp ? null : (
          <Text variant="muted" style={styles.centre}>
            {cap(puzzle.start.name)} to {puzzle.goal.name} in {g.moves} {g.moves === 1 ? 'move' : 'moves'}.
          </Text>
        )}
        {!puzzle.free && !gaveUp ? (
          <RankRow day={puzzle.date} finish={g.finish} ranked={g.serverResult?.ranked ?? true} saved={g.serverResult} onRetry={g.retryFinish} />
        ) : null}
        {gaveUp ? null : (
          <View style={styles.three}>
            <Cell big={`${g.moves}`} small={` / ${puzzle.par}`} label="moves / par" />
            <Cell big={`${g.hints}`} label={g.hints === 1 ? 'hint' : 'hints'} />
            <Cell big={g.serverResult ? formatDuration(g.serverResult.durationMs) : '—'} label="time" />
          </View>
        )}
        {gaveUp ? null : (
          <View style={{ alignItems: 'center' }}>
            <Squares deltas={g.game.deltas} size={20} />
          </View>
        )}
        {gaveUp ? (
          g.way?.length ? (
            <WayChain steps={g.way} />
          ) : (
            <Text variant="muted">Loading the way…</Text>
          )
        ) : route ? (
          <View style={{ gap: Spacing.two }}>
            <Text variant="mono" style={styles.cap}>
              Your route
            </Text>
            <RouteText steps={route} />
          </View>
        ) : null}
        {!puzzle.free ? <Countdown /> : null}
      </ScrollView>
      <BottomArea>
        <View style={{ flexDirection: 'row', gap: Spacing.two }}>
          {!gaveUp ? <Button label="Share" primary size="lg" onPress={() => void g.share()} style={{ flex: 1 }} /> : null}
          {puzzle.free ? (
            <Button label="New game" primary={gaveUp} size="lg" onPress={onNewGame} style={{ flex: 1 }} />
          ) : (
            // The longer label gets the wider half, so it fits a 375pt phone.
            <Button label="Play Combine’s daily" primary={gaveUp} size="lg" onPress={playCombineDaily} style={{ flex: gaveUp ? 1 : 1.7 }} />
          )}
        </View>
        {puzzle.free && onDaily ? (
          <View style={{ alignItems: 'center' }}>
            <TextButton label="Play today’s Link" onPress={onDaily} />
          </View>
        ) : null}
        {g.shareStatus ? (
          <Text variant="muted" accessibilityLiveRegion="polite" style={styles.centre}>
            {g.shareStatus}
          </Text>
        ) : null}
      </BottomArea>
    </View>
  );
}

/** The Link leaderboard, on today's board (the web's `/leaderboard?game=link`). */
const openLinkBoard = () => router.navigate({ pathname: '/leaderboard', params: { game: 'link', t: String(Date.now()) } });

/**
 * The web's rank row (LinkResultSheet). Signed in, it opens today's Link
 * leaderboard and reads "#N of M today" once the result is saved
 * (`GET /api/link/daily/rank`, T-0578: among every ranked solve by a
 * signed-in account, not just the board's top 100), "… ranking" while that
 * loads, and "Saved · on today’s leaderboard" if the rank can't be had
 * (C10). A result saved with moves the server didn't tally is "unranked:
 * played signed out". A guest, silent anonymous account or not, gets the
 * web's sign-in prompt, which opens the sign-in sheet (T-0577). App only:
 * a result that couldn't be saved says so, and tapping sends it again.
 */
function RankRow({
  day,
  finish,
  ranked,
  saved,
  onRetry,
}: {
  day: string;
  finish: FinishState;
  ranked: boolean;
  /** The server's saved result; a new one (pull to refresh) re-reads the rank. */
  saved: unknown;
  onRetry: () => void;
}) {
  const c = useTheme();
  const session = useSession();
  const guest = finish === 'guest' || (session.status === 'ready' && !session.user);
  const [rank, setRank] = useState<{ position: number; total: number } | null | 'loading' | 'none'>(null);
  const wantRank = !guest && finish === 'saved' && ranked && !!day;
  useEffect(() => {
    if (!wantRank) return;
    let live = true;
    setRank((r) => (r && typeof r === 'object' ? r : 'loading'));
    api.linkRank(day).then(
      (r) => live && setRank(r ?? 'none'),
      () => live && setRank((r) => (r && typeof r === 'object' ? r : 'none')),
    );
    return () => {
      live = false;
    };
  }, [wantRank, day, saved]);
  const [pos, label] = guest
    ? ['Sign in', 'to save it and rank from tomorrow']
    : finish === 'saved'
      ? !ranked
        ? ['—', 'unranked: played signed out']
        : rank && typeof rank === 'object'
          ? [`#${rank.position}`, `of ${rank.total} today`]
          : rank === 'none'
            ? ['Saved', 'on today’s leaderboard']
            : ['…', 'ranking']
      : finish === 'failed'
        ? ['—', 'couldn’t save the result · try again']
        : ['…', 'saving result'];
  const onPress = guest
    ? () => openSignIn('Sign in to save today’s result and rank on the leaderboard from tomorrow.')
    : finish === 'failed'
      ? onRetry
      : finish === 'saved'
        ? openLinkBoard
        : undefined;
  const a11y = guest
    ? 'Sign in to save it and rank from tomorrow'
    : finish === 'saved'
      ? `${pos === '…' ? 'Ranking' : `${pos} ${label}`}. Open today's Link leaderboard`
      : finish === 'failed'
        ? 'Couldn’t save the result. Try again'
        : 'Saving result';
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={a11y}
      style={({ pressed }) => [styles.rank, { borderColor: c.ink, backgroundColor: pressed && onPress ? c.soft : c.surface }]}>
      {/* A word ("Sign in", "Saved") sets smaller than a rank, so its line fits a phone. */}
      <Text style={[styles.rankPos, /^[#…—]/.test(pos) ? null : styles.rankWord, { color: c.ink }]}>{pos}</Text>
      <Text numberOfLines={1} style={[styles.rankLabel, { color: c.muted }]}>
        {label}
      </Text>
      {onPress ? <Text style={[styles.rankChev, { color: c.muted }]}>›</Text> : null}
    </Pressable>
  );
}

function Cell({ big, small, label }: { big: string; small?: string; label: string }) {
  const c = useTheme();
  return (
    <View style={[styles.cell, { borderColor: c.ink, backgroundColor: c.surface }]}>
      <Text numberOfLines={1} style={[styles.cellBig, { color: c.ink }]}>
        {big}
        {small ? <Text style={[styles.cellSmall, { color: c.muted }]}>{small}</Text> : null}
      </Text>
      <Text style={{ fontSize: 11.5, color: c.ink }}>{label}</Text>
    </View>
  );
}

function Countdown() {
  const [ms, setMs] = useState(() => msUntilLocalMidnight());
  useEffect(() => {
    const id = setInterval(() => setMs(msUntilLocalMidnight()), 1000);
    return () => clearInterval(id);
  }, []);
  return <Text style={[styles.centre, { fontSize: 15 }]}>Next Link in {formatCountdown(ms)}</Text>;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flexGrow: 1 },
  hidden: { display: 'none' },
  center: { alignItems: 'center', justifyContent: 'center', padding: Spacing.four },
  // Native headers pad their trailing items; the web test harness's doesn't.
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, marginRight: Platform.OS === 'web' ? Spacing.three : 0 },
  startBody: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: Spacing.five, paddingVertical: Spacing.four, gap: Spacing.five },
  resultBody: { padding: Spacing.five, gap: Spacing.three },
  centre: { textAlign: 'center' },
  big: { fontFamily: Fonts.heavy, fontSize: 30, lineHeight: 34, textAlign: 'center' },
  dash: { flex: 1, borderLeftWidth: 2, borderStyle: 'dashed' },
  // A dashed rail from the start tile down to the goal's, par beside it.
  connector: { flexDirection: 'row', alignItems: 'center', gap: Spacing.four, minHeight: 48 },
  rail: { width: 64, alignSelf: 'stretch', alignItems: 'center' },
  endPoint: { flexDirection: 'row', alignItems: 'center', gap: Spacing.four },
  parPill: { borderWidth: Border.width, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 4 },
  // The web's .cb3: three boxed cells, as Combine's result card draws them.
  three: { flexDirection: 'row', gap: 8, alignSelf: 'stretch' },
  cell: { flex: 1, minWidth: 0, alignItems: 'center', paddingVertical: 8, paddingHorizontal: 4, borderWidth: 1.5, borderRadius: 3 },
  cellBig: { fontFamily: Fonts.monoMedium, fontSize: 20, lineHeight: 26 },
  cellSmall: { fontFamily: Fonts.mono, fontSize: 14 },
  cap: { fontSize: 11, letterSpacing: 1, textTransform: 'uppercase' },
  // The web's .cbrankrow.
  rank: { flexDirection: 'row', alignItems: 'baseline', gap: 10, alignSelf: 'stretch', minHeight: 48, paddingVertical: 10, paddingHorizontal: 14, borderWidth: 1.5, borderRadius: 3 },
  rankPos: { fontFamily: Fonts.monoMedium, fontSize: 28, lineHeight: 30 },
  rankWord: { fontSize: 18, lineHeight: 22 },
  rankLabel: { flex: 1, minWidth: 0, fontSize: 12 },
  rankChev: { fontFamily: Fonts.mono, fontSize: 22, lineHeight: 24 },
});
