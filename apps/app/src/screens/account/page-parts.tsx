import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Card } from '@/components/card';
import { Btn } from '@/components/feedback-sheet';
import { Text } from '@/components/text';
import { Fonts } from '@/constants/theme';
import { openSignIn } from '@/lib/sign-in';

/** The web's `YYYY-MM-DD` in the player's own time zone. */
export function fmtDay(iso: string): string {
  const d = new Date(iso);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/** "Play Combine" links: Everything, endless, as the web's /combine opens. */
export const playCombine = () => router.navigate({ pathname: '/combine', params: { mode: 'endless', theme: 'everything' } });

/** An account sub-page's head, as the web's `.phero`: eyebrow, title, intro. */
export function PageHead({ kicker, title, intro }: { kicker: string; title: string; intro: string }) {
  return (
    <View style={{ gap: 6 }}>
      <Text variant="kicker">{kicker}</Text>
      <Text variant="title" accessibilityRole="header">
        {title}
      </Text>
      <Text variant="muted" style={{ fontSize: 15, lineHeight: 22 }}>
        {intro}
      </Text>
    </View>
  );
}

/** Signed out (the web redirects to sign-in): the sign-in sheet, here. */
export function SignedOutNote({ what }: { what: string }) {
  return (
    <Card>
      <Text variant="muted">Sign in to see {what}.</Text>
      <View style={{ alignSelf: 'flex-start' }}>
        <Btn label="Sign in" primary onPress={() => openSignIn()} />
      </View>
    </Card>
  );
}

/** Cells at a fixed share of the row, so the grid lines up like the web's auto-fit columns. */
export function Grid({ children, columns = 2 }: { children: ReactNode; columns?: 2 | 3 }) {
  const items = (Array.isArray(children) ? children.flat() : [children]).filter(Boolean);
  return (
    <View style={styles.grid}>
      {items.map((child, i) => (
        <View key={i} style={{ width: columns === 3 ? '30%' : '46%' }}>
          {child}
        </View>
      ))}
    </View>
  );
}

/** A labelled number, as the web's account `Stat`. `small` is the tier count's 18px. */
export function Stat({ label, value, hint, small }: { label: string; value: string; hint?: string; small?: boolean }) {
  return (
    <View>
      <Text variant="mono" style={styles.label}>
        {label}
      </Text>
      <Text style={[styles.value, small && { fontSize: 18, lineHeight: 24 }]}>{value}</Text>
      {hint ? (
        <Text variant="muted" style={{ fontSize: 12, lineHeight: 16 }}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 16 },
  label: { fontSize: 10, lineHeight: 14, letterSpacing: 0.8, textTransform: 'uppercase' },
  value: { fontFamily: Fonts.monoMedium, fontSize: 22, lineHeight: 28, marginTop: 2 },
});
