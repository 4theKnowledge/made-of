import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { Card } from '@/components/card';
import { ItemTile } from '@/components/item-tile';
import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { Border, Fonts } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api } from '@/lib/api';
import { useFetch } from '@/lib/use-fetch';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Play, the app's home (D15): today first. The web hero's pitch moves to
 * first-launch onboarding (Phase 4); here it's a one-line tagline.
 */
export default function PlayScreen() {
  const c = useTheme();
  const today = useFetch(() => api.linkToday(), []);
  const date = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <Screen onRefresh={today.retry} refreshing={today.refreshing}>
      <View style={{ gap: 4 }}>
        <Text variant="kicker">{date}</Text>
        <Text variant="title">Today</Text>
        <Text variant="muted">Everything is made of something.</Text>
      </View>

      <Card>
        <Text variant="kicker">Daily puzzle</Text>
        <Text variant="heading">{today.data ? `Link #${today.data.number}` : 'Link'}</Text>
        {today.data ? (
          <>
            <View style={styles.today}>
              <View style={styles.end}>
                <ItemTile name={today.data.start.name} tier={today.data.start.tier} symbol={today.data.start.symbol} size="md" />
                <Text style={styles.endName} numberOfLines={2}>{cap(today.data.start.name)}</Text>
              </View>
              <Text style={[styles.arrow, { color: c.muted }]}>→</Text>
              <View style={styles.end}>
                <ItemTile name={today.data.goal.name} tier={today.data.goal.tier} symbol={today.data.goal.symbol} size="md" />
                <Text style={styles.endName} numberOfLines={2}>{cap(today.data.goal.name)}</Text>
              </View>
            </View>
            <Text variant="muted">Get from one to the other by what each is made of. Par {today.data.par}.</Text>
          </>
        ) : (
          <LoadState {...today} />
        )}
        <Button label="Coming next" disabled />
      </Card>

      <Card>
        <Text variant="kicker">Game</Text>
        <Text variant="heading">Combine</Text>
        <Text variant="muted">Drag touching things together to make a third, and chase a high score. Today’s daily and endless runs.</Text>
        <Button label="Coming soon" disabled />
      </Card>

      <Pressable
        onPress={() => router.navigate('/explore')}
        accessibilityRole="search"
        accessibilityLabel="Explore: find anything"
        style={({ pressed }) => [styles.search, { borderColor: c.ink, backgroundColor: pressed ? c.soft : c.surface }]}>
        <Text variant="muted">Find anything and see what it’s made of…</Text>
      </Pressable>
    </Screen>
  );
}

function Button({ label, onPress, disabled }: { label: string; onPress?: () => void; disabled?: boolean }) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.button,
        { borderColor: disabled ? c.line : c.ink, backgroundColor: pressed ? c.soft : 'transparent' },
      ]}>
      <Text style={{ fontFamily: Fonts.medium, color: disabled ? c.muted : c.ink }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  today: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'center', gap: 16, marginVertical: 8 },
  end: { alignItems: 'center', gap: 6, width: 110 },
  endName: { fontFamily: Fonts.bold, textAlign: 'center' },
  arrow: { fontSize: 24, marginTop: 18 },
  search: { borderWidth: Border.width, borderRadius: Border.radius, paddingHorizontal: 16, minHeight: 52, justifyContent: 'center' },
  button: {
    alignSelf: 'flex-start',
    borderWidth: Border.width,
    borderRadius: Border.radius,
    paddingVertical: 10,
    paddingHorizontal: 16,
    minHeight: 44,
    justifyContent: 'center',
    marginTop: 6,
  },
});
