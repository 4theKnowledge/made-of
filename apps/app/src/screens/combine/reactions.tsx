import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Text } from '@/components/text';
import { Fonts, type Palette } from '@/constants/theme';
import { haptic } from '@/lib/haptics';

import { combineRunApi, type Reaction } from './api';

const UP = 'M4 14 H10 V28 H4 Z M10 14 H16 L20 4 Q23 4 23 7 V12 H28 Q30 12 30 14 L28 26 Q27.5 28 25 28 H10 Z';
const DOWN = 'M4 4 H10 V18 H4 Z M10 4 H25 Q27.5 4 28 6 L30 18 Q30 20 28 20 H23 V25 Q23 28 20 28 L16 18 H10 Z';
const FLAG = 'M5 4 H9 V29 H5 Z M9 4 H26 L22 10 L26 16 H9 Z';

/**
 * The web's ReactionButtons: thumbs up, thumbs down and report, with
 * "Good / Issue / Report" labels on the detail card and icons only on the
 * discovery card. Votes need an account (the server enforces it); signed
 * out, a thumb asks the player to sign in. After a downvote, "Tell us
 * why?" opens the report.
 */
export function ReactionButtons({
  target,
  id,
  signedIn,
  colors,
  ink,
  labels,
  onReport,
  onSignInNeeded,
  onDownPick,
  version = 0,
}: {
  target: 'recipe' | 'item';
  id: string;
  signedIn: boolean;
  colors: Palette;
  /** The colour the buttons take (the toast's ink on a pastel card). */
  ink?: string;
  labels?: boolean;
  onReport?: () => void;
  onSignInNeeded?: () => void;
  /** The detail card: a thumbs-down asks what it's about first (the web's picker). */
  onDownPick?: () => void;
  /** Bump to re-read the counts after a vote made elsewhere (the picker). */
  version?: number;
}) {
  const [state, setState] = useState<Reaction | null>(null);
  const [why, setWhy] = useState(false);
  useEffect(() => {
    let live = true;
    combineRunApi.reaction(target, id).then(
      (r) => live && setState(r),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [target, id, version]);
  const mine = state?.mine ?? null;
  const color = ink ?? colors.ink;
  const vote = (value: -1 | 0 | 1) => {
    if (!signedIn) return onSignInNeeded?.();
    haptic('hint');
    setState((cur) => {
      const c = cur ?? { mine: null, up: 0, down: 0 };
      let { up, down } = c;
      if (c.mine === 1) up = Math.max(0, up - 1);
      if (c.mine === -1) down = Math.max(0, down - 1);
      if (value === 1) up += 1;
      if (value === -1) down += 1;
      return { mine: value === 0 ? null : value, up, down };
    });
    setWhy(value === -1);
    void combineRunApi.react(target, id, value).catch(() => {});
  };
  const what = target === 'recipe' ? 'this recipe' : 'this item';
  const btn = (d: string, on: boolean, onBg: string, label: string, word: string, onPress: () => void) => (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={label}
      hitSlop={6}
      style={[styles.btn, labels && styles.btnLabeled, { borderColor: on ? onBg : color, backgroundColor: on ? onBg : 'transparent' }]}>
      <Svg width={16} height={16} viewBox="0 0 32 32">
        <Path d={d} fill={on ? '#fff' : 'none'} stroke={on ? '#fff' : color} strokeWidth={2.4} strokeLinejoin="round" />
      </Svg>
      {labels ? <Text style={[styles.lab, { color: on ? '#fff' : color }]}>{word}</Text> : null}
    </Pressable>
  );
  return (
    <View style={[styles.wrap, labels && { alignItems: 'center' }]} accessibilityLabel={`React to ${what}`}>
      <View style={styles.row}>
        {btn(UP, mine === 1, colors.good, `Thumbs up for ${what}`, 'Good', () => vote(mine === 1 ? 0 : 1))}
        {btn(DOWN, mine === -1, '#cc8844', `Thumbs down for ${what}`, 'Issue', () => {
          if (mine !== -1 && onDownPick) {
            if (!signedIn) return onSignInNeeded?.();
            return onDownPick();
          }
          vote(mine === -1 ? 0 : -1);
        })}
        {onReport
          ? btn(FLAG, false, color, `Report ${what}`, 'Report', () => {
              setWhy(false);
              onReport();
            })
          : null}
      </View>
      {why && onReport ? (
        <Pressable onPress={onReport} accessibilityRole="button" hitSlop={6}>
          <Text style={[styles.why, { color }]}>Tell us why?</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 4, alignItems: 'flex-start' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  btn: { width: 28, height: 28, borderWidth: 1.5, borderRadius: 3, alignItems: 'center', justifyContent: 'center' },
  btnLabeled: { width: 'auto', flexDirection: 'row', gap: 5, paddingHorizontal: 10, height: 32 },
  lab: { fontFamily: Fonts.mono, fontSize: 12.5 },
  why: { fontFamily: Fonts.mono, fontSize: 10, letterSpacing: 0.4, textDecorationLine: 'underline', opacity: 0.75 },
});
