import { BottomSheet, RNHostView } from '@expo/ui';
import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import type { BoardPuzzle } from './api';
import { cap } from './game';
import { LinkButton } from './parts';

/**
 * The web's How to play for Link: the same five steps, text only. Step 2
 * says above / below for the app's vertical board, where the web's bowtie
 * says left / right (T-0555).
 */
const STEPS = [
  ['You’re on the coloured card', 'The pictogram in the middle is where you are. Everything around it is one link away.'],
  ['Tap a chip to move', 'The row above is what the current thing comes from. The row below is what it goes into.'],
  ['Watch the squares', 'A green square means that move got you closer, yellow is level, red is further away.'],
  ['Some things are closed', 'Busy hubs like water and steel, and the elements, are closed in puzzles so you have to find a real route.'],
  ['Stuck? Take a free hint', 'Hints point at a neighbour that gets you closer. You can also undo your last move, or ask to see one shortest way.'],
] as const;

export function HelpSheet({ open, onClose, puzzle }: { open: boolean; onClose: () => void; puzzle?: BoardPuzzle }) {
  const c = useTheme();
  return (
    <BottomSheet isPresented={open} onDismiss={onClose} containerColor={c.surface}>
      <RNHostView matchContents={{ vertical: true }}>
        <View style={styles.body}>
          <Text variant="kicker">{!puzzle || puzzle.free ? 'Free play' : `Daily link #${puzzle.number}`}</Text>
          <Text variant="heading">
            {puzzle
              ? `Get from ${cap(puzzle.start.name)} to ${puzzle.goal.name} in ${puzzle.par} moves.`
              : 'Pick a start and a goal, then get from one to the other.'}
          </Text>
          {STEPS.map(([title, body], i) => (
            <View key={title} style={styles.step}>
              <Text style={[styles.n, { color: c.accent }]}>{i + 1}</Text>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ fontFamily: Fonts.bold }}>{title}</Text>
                <Text variant="muted">{body}</Text>
              </View>
            </View>
          ))}
          {puzzle ? <Text variant="mono">Par is {puzzle.par} moves. Hints are free, but they show up on your result card.</Text> : null}
          <LinkButton label="Play" primary onPress={onClose} />
        </View>
      </RNHostView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: Spacing.three, paddingBottom: Spacing.five },
  step: { flexDirection: 'row', gap: 12 },
  n: { fontFamily: Fonts.heavy, fontSize: 18, width: 18 },
});
