import { Pressable, StyleSheet, View } from 'react-native';

import { ItemTile } from '@/components/item-tile';
import { Text } from '@/components/text';
import { Border, Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import type { BoardPuzzle, ItemCard, MoveDelta } from './api';
import { cap } from './game';
import { LinkButton, Squares } from './parts';

/**
 * The web's `.lkbar` at phone width: mode label and stats, start → goal,
 * the move squares, Hint / Undo / Show me the way, then one message line.
 */
export function PuzzleBar({
  puzzle,
  moves,
  hints,
  deltas,
  done,
  busy,
  canUndo,
  hintMsg,
  errMsg,
  onHint,
  onUndo,
  onGiveUp,
  onDismissErr,
  onHelp,
}: {
  puzzle: BoardPuzzle;
  moves: number;
  hints: number;
  deltas: MoveDelta[];
  done: boolean;
  busy: boolean;
  canUndo: boolean;
  hintMsg: string;
  errMsg: string;
  onHint: () => void;
  onUndo: () => void;
  onGiveUp: () => void;
  onDismissErr: () => void;
  onHelp: () => void;
}) {
  const c = useTheme();
  return (
    <View style={[styles.bar, { backgroundColor: c.surface, borderColor: c.ink, boxShadow: `0 3px 0 ${c.ink}` }]}>
      <View style={styles.top}>
        <Text style={[styles.meta, { color: c.ink }]} numberOfLines={1}>
          {puzzle.free ? 'Free play' : `Daily link #${puzzle.number}`}
        </Text>
        <View style={styles.stats} accessibilityLiveRegion="polite">
          <Stat n={moves} label={moves === 1 ? 'move' : 'moves'} />
          <Stat n={puzzle.par} label="par" />
          <Stat n={hints} label={hints === 1 ? 'hint' : 'hints'} />
        </View>
        <Pressable
          onPress={onHelp}
          accessibilityRole="button"
          accessibilityLabel="How to play"
          hitSlop={4}
          style={({ pressed }) => [styles.help, { borderColor: c.ink, backgroundColor: pressed ? c.soft : 'transparent' }]}>
          <Text style={{ fontFamily: Fonts.bold, color: c.ink }}>?</Text>
        </Pressable>
      </View>

      <View style={styles.goal}>
        <End item={puzzle.start} />
        <Text style={[styles.arrow, { color: c.ink }]} aria-hidden>
          →
        </Text>
        <End item={puzzle.goal} />
      </View>

      <Squares deltas={deltas} />

      <View style={styles.buttons}>
        <LinkButton label="Hint" onPress={onHint} disabled={done || busy} style={styles.grow} />
        <LinkButton label="Undo" onPress={onUndo} disabled={done || !canUndo || busy} style={styles.grow} />
        <LinkButton label="Show me the way" onPress={onGiveUp} disabled={done || busy} style={styles.growMore} />
      </View>

      {errMsg ? (
        <View style={styles.msgRow} accessibilityRole="alert">
          <Text style={[styles.msg, { color: c.bad }]}>{errMsg}</Text>
          <Pressable onPress={onDismissErr} accessibilityRole="button" hitSlop={10}>
            <Text style={[styles.msg, { color: c.bad, textDecorationLine: 'underline' }]}>Dismiss</Text>
          </Pressable>
        </View>
      ) : hintMsg ? (
        <Text style={styles.msg} accessibilityLiveRegion="polite">
          {hintMsg}
        </Text>
      ) : null}
    </View>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  const c = useTheme();
  return (
    <Text style={{ fontFamily: Fonts.body, fontSize: 12, color: c.muted }}>
      <Text style={{ fontFamily: Fonts.bold, fontSize: 17, color: c.ink }}>{n}</Text> {label}
    </Text>
  );
}

function End({ item }: { item: ItemCard }) {
  return (
    <View style={styles.end}>
      <ItemTile name={item.name} tier={item.tier} symbol={item.symbol} kind={item.kind} size="sm" />
      <Text style={styles.endName} numberOfLines={2}>
        {cap(item.name)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    borderWidth: Border.width,
    borderRadius: Border.radius,
    padding: Spacing.three,
    gap: Spacing.three,
  },
  top: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  meta: { flex: 1, fontFamily: Fonts.bold, fontSize: 16 },
  stats: { flexDirection: 'row', gap: 10, alignItems: 'baseline' },
  help: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: Border.width,
    alignItems: 'center',
    justifyContent: 'center',
  },
  goal: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  arrow: { fontSize: 20, flexShrink: 0 },
  end: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0 },
  endName: { flexShrink: 1, fontFamily: Fonts.medium, fontSize: 14, lineHeight: 17 },
  buttons: { flexDirection: 'row', gap: 6 },
  grow: { flexGrow: 1 },
  growMore: { flexGrow: 2 },
  msgRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'baseline' },
  msg: { fontSize: 14, lineHeight: 20 },
});
