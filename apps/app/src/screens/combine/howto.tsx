import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { Fonts, type Palette } from '@/constants/theme';

import { CbButton, Sheet } from './sheets';

/**
 * The web's How to play for Combine (howToPlay.tsx, T-0461): the rules of
 * the mode you're in, same titles and copy. Text only, like the app's Link
 * help sheet; the web's animated glyphs aren't ported.
 */
type Step = readonly [string, string];

const HELPERS: Step = ['Helpers get you unstuck', 'Hints, swaps, moves, pulls and more. Each use spends a charge.'];
const CRUMBLE: Step = [
  'Idle tiles crumble',
  'A tile nothing can use yet starts a countdown and falls off when it runs out. The fuller the board, the faster it goes. The run ends when the board fills up.',
];

export function combineHowToPlay(mode: 'endless' | 'daily' | 'fast', missions: boolean): { title: string; steps: Step[] } {
  if (mode === 'daily') {
    return {
      title: 'One puzzle a day, the same for everyone.',
      steps: [
        ['Make today’s list', 'The list at the top shows what to make. Make everything on it to finish the puzzle.'],
        ['Fewer turns ranks higher', 'The leaderboard ranks on how many turns you took to finish the list. Every placement, pull and helper counts as a turn.'],
        ['Bonus items are optional', 'After the list, keep going for the harder bonus row. Bonus items don’t cost you anything and only break ties.'],
        CRUMBLE,
        HELPERS,
      ],
    };
  }
  if (mode === 'fast') {
    return {
      title: 'A quick game that’s all about the score.',
      steps: [
        ['Every combine scores', 'Bigger results score more. Making a finished thing ships it off the board for a bonus.'],
        ['Chain for more', 'When one combine sets off another, the chain multiplies the points.'],
        CRUMBLE,
        HELPERS,
      ],
    };
  }
  if (!missions) {
    return {
      title: 'A long run with no finish line.',
      steps: [
        ['Every combine scores', 'Bigger results score more, and shipping a finished thing pays a bonus. Your best score is kept.'],
        ['Discoveries open chapters', 'Each new thing you make fills the chapter bar. A new chapter brings new tiles and helpers.'],
        CRUMBLE,
        HELPERS,
      ],
    };
  }
  return {
    title: 'Finish missions, level up, and don’t run out of lives.',
    steps: [
      [
        'Three missions at a time',
        'The cards at the top are your missions. Finish one for points and sometimes a helper, and a new one takes its place. Tap a card to see what it needs.',
      ],
      ['Three missions, one level', 'Every three missions you finish takes you up a level. Each level gives you a bigger hold and more helpers.'],
      [
        'Watch the turns',
        'The number on each card is how many turns you have left. If it hits zero you lose a life and get a new mission. Lose all three lives and the run ends. Levelling up gives a life back.',
      ],
      [
        'New things pay best',
        'Making something you’ve never made before pays a big bonus. Making the same thing over and over in one run pays less each time.',
      ],
      CRUMBLE,
      HELPERS,
    ],
  };
}

export function HowToSheet({
  open,
  onClose,
  mode,
  missions,
  themeName,
  colors,
}: {
  open: boolean;
  onClose: () => void;
  mode: 'endless' | 'daily' | 'fast';
  missions: boolean;
  themeName: string;
  colors: Palette;
}) {
  const h = combineHowToPlay(mode, missions);
  return (
    <Sheet open={open} onClose={onClose} colors={colors} label="How to play">
      <Text variant="kicker">Combine · {themeName} · how to play</Text>
      <Text variant="heading">{h.title}</Text>
      {h.steps.map(([title, body], i) => (
        <View key={title} style={styles.step}>
          <Text style={[styles.n, { color: colors.accent }]}>{i + 1}</Text>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ fontFamily: Fonts.bold, color: colors.ink }}>{title}</Text>
            <Text variant="muted">{body}</Text>
          </View>
        </View>
      ))}
      <CbButton label="Close" onPress={onClose} colors={colors} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  step: { flexDirection: 'row', gap: 12 },
  n: { fontFamily: Fonts.heavy, fontSize: 18, width: 18 },
});
