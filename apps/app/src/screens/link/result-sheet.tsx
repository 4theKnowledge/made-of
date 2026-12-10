import { BottomSheet, RNHostView } from '@expo/ui';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { Border, Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import type { BoardPuzzle, LinkResult, MoveDelta, WayStep } from './api';
import { cap, formatCountdown, formatDuration, msUntilLocalMidnight, verdict } from './game';
import { LinkButton, Squares } from './parts';
import type { FinishState } from './use-link-game';
import { WayChain } from './way';

/**
 * The end-of-puzzle sheet (the web's LinkResultSheet), as a native bottom
 * sheet. Solved: verdict, the save/rank row, moves / par, hints, time, the
 * squares, the next-daily countdown, Share. Gave up: the same frame with
 * one shortest way, which the web shows in a panel under the board.
 *
 * Free play, as on the web: "Link · Free play", no rank row and no
 * countdown (nothing is recorded), then New game and Play today's Link.
 */
export function ResultSheet({
  open,
  onClose,
  puzzle,
  moves,
  hints,
  deltas,
  gaveUp,
  way,
  serverResult,
  finish,
  onShare,
  shareStatus,
  onNewGame,
  onDaily,
}: {
  open: boolean;
  onClose: () => void;
  puzzle: BoardPuzzle;
  moves: number;
  hints: number;
  deltas: MoveDelta[];
  gaveUp: boolean;
  way: WayStep[] | null;
  serverResult: LinkResult | null;
  finish: FinishState;
  onShare: () => void;
  shareStatus: string;
  /** Free play: pick a new pair. */
  onNewGame?: () => void;
  /** Free play: switch to today's daily. */
  onDaily?: () => void;
}) {
  const c = useTheme();
  const free = puzzle.free;
  return (
    <BottomSheet isPresented={open} onDismiss={onClose} containerColor={c.surface} testID="link-result">
      <RNHostView matchContents={{ vertical: true }}>
        <View style={styles.body} accessibilityLabel="Link result">
          <View style={styles.headRow}>
            <Text variant="kicker" style={{ flex: 1 }}>
              {free ? 'Link · Free play' : `Daily Link #${puzzle.number} · ${puzzle.date}`}
            </Text>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close"
              hitSlop={8}
              style={({ pressed }) => [styles.close, { backgroundColor: pressed ? c.soft : 'transparent' }]}>
              <Text style={{ fontSize: 20, color: c.ink }}>✕</Text>
            </Pressable>
          </View>

          <Text style={[styles.big, { color: c.ink }]}>
            {gaveUp ? `One shortest way from ${cap(puzzle.start.name)} to ${puzzle.goal.name}` : verdict(moves, puzzle.par, hints)}
          </Text>
          {gaveUp ? (
            way && way.length > 0 ? <WayChain steps={way} /> : null
          ) : (
            <>
              <Text variant="muted">
                {cap(puzzle.start.name)} to {puzzle.goal.name} in {moves} {moves === 1 ? 'move' : 'moves'}.
              </Text>
              {free ? null : <RankRow finish={finish} ranked={serverResult?.ranked ?? true} />}
            </>
          )}

          <View style={[styles.three, { borderColor: c.line }]}>
            <Cell big={`${moves}`} small={` / ${puzzle.par}`} label="moves / par" />
            <Cell big={`${hints}`} label={hints === 1 ? 'hint' : 'hints'} />
            <Cell big={serverResult ? formatDuration(serverResult.durationMs) : '—'} label="time" />
          </View>

          <Squares deltas={deltas} size={18} />
          {free ? null : <Countdown />}

          {free ? (
            <View style={styles.actions}>
              {!gaveUp ? <LinkButton label="Share" onPress={onShare} style={styles.action} /> : null}
              <LinkButton
                label="New game"
                primary
                onPress={() => {
                  onClose();
                  onNewGame?.();
                }}
                style={styles.action}
              />
              <LinkButton
                label="Play today’s Link"
                onPress={() => {
                  onClose();
                  onDaily?.();
                }}
                style={styles.action}
              />
            </View>
          ) : (
            <View style={styles.actions}>
              {!gaveUp ? <LinkButton label="Share" onPress={onShare} primary style={{ flexGrow: 1 }} /> : null}
              <LinkButton
                label="Back to Play"
                onPress={() => {
                  onClose();
                  router.back();
                }}
                style={{ flexGrow: 1 }}
              />
            </View>
          )}
          {shareStatus ? (
            <Text variant="muted" accessibilityLiveRegion="polite">
              {shareStatus}
            </Text>
          ) : null}
        </View>
      </RNHostView>
    </BottomSheet>
  );
}

/**
 * The web's rank row. Signing in doesn't exist in the app yet, so a guest
 * sees the web's copy without a working button, and keeps the result on
 * this device.
 */
function RankRow({ finish, ranked }: { finish: FinishState; ranked: boolean }) {
  const c = useTheme();
  const [pos, label] =
    finish === 'guest'
      ? ['Sign in', 'to save it and rank from tomorrow']
      : finish === 'saved'
        ? ranked
          ? ['Saved', 'on today’s leaderboard']
          : ['—', 'unranked: played signed out']
        : finish === 'failed'
          ? ['—', 'couldn’t save the result']
          : ['…', 'saving result'];
  return (
    <View style={{ gap: 4 }}>
      <View style={[styles.rank, { borderColor: c.line, backgroundColor: c.soft }]}>
        <Text style={{ fontFamily: Fonts.bold, fontSize: 16, color: c.ink }}>{pos}</Text>
        <Text variant="muted" style={{ flex: 1 }}>
          {label}
        </Text>
      </View>
      {finish === 'guest' ? (
        <Text variant="mono" style={{ fontSize: 11 }}>
          Signing in comes to the app soon. Your result stays on this device.
        </Text>
      ) : null}
    </View>
  );
}

function Cell({ big, small, label }: { big: string; small?: string; label: string }) {
  const c = useTheme();
  return (
    <View style={styles.cell}>
      <Text style={{ fontFamily: Fonts.heavy, fontSize: 22, color: c.ink }}>
        {big}
        {small ? <Text style={{ fontFamily: Fonts.body, fontSize: 15, color: c.muted }}>{small}</Text> : null}
      </Text>
      <Text variant="mono" style={{ fontSize: 11 }}>
        {label}
      </Text>
    </View>
  );
}

function Countdown() {
  const [ms, setMs] = useState(() => msUntilLocalMidnight());
  useEffect(() => {
    const id = setInterval(() => setMs(msUntilLocalMidnight()), 1000);
    return () => clearInterval(id);
  }, []);
  return <Text variant="mono">Next Link in {formatCountdown(ms)}</Text>;
}

const styles = StyleSheet.create({
  body: { gap: Spacing.three, paddingBottom: Spacing.five },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  close: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  big: { fontFamily: Fonts.heavy, fontSize: 24, lineHeight: 28 },
  rank: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: Border.width,
    borderRadius: Border.radius,
    paddingHorizontal: 12,
    minHeight: 48,
  },
  three: { flexDirection: 'row', borderTopWidth: 1, borderBottomWidth: 1, paddingVertical: 10 },
  cell: { flex: 1, alignItems: 'center', gap: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  action: { flexGrow: 1, flexBasis: '40%' },
});
