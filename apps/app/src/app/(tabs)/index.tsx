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

/** Play: the web home's composition (hero, then Combine, Link, Explore). */
export default function PlayScreen() {
  const today = useFetch(() => api.linkToday(), []);
  return (
    <Screen onRefresh={today.retry} refreshing={today.refreshing}>
      <View style={{ gap: 8 }}>
        <Text variant="title">Everything is made of something.</Text>
        <Text variant="muted">
          Made Of turns learning how the world is built into a game. Trace anything, from the big bang to the
          internet.
        </Text>
      </View>

      <Card>
        <Text variant="kicker">Game</Text>
        <Text variant="heading">Combine</Text>
        <Text variant="muted">
          Drag touching things together to make a third, and watch recipes chain. Rebuilt for touch, coming to
          the app last.
        </Text>
        <Button label="Coming soon" disabled />
      </Card>

      <Card>
        <Text variant="kicker">Daily puzzle</Text>
        <Text variant="heading">Link</Text>
        <Text variant="muted">
          Get from one thing to another by following what each is made of. One new puzzle a day, with a par to
          beat.
        </Text>
        {today.data ? (
          <View style={styles.today}>
            <ItemTile name={today.data.start.name} tier={today.data.start.tier} symbol={today.data.start.symbol} size="sm" />
            <Text style={styles.arrow}>→</Text>
            <ItemTile name={today.data.goal.name} tier={today.data.goal.tier} symbol={today.data.goal.symbol} size="sm" />
            <View style={{ flexShrink: 1 }}>
              <Text variant="mono">Link #{today.data.number}</Text>
              <Text style={{ fontFamily: Fonts.bold }}>
                {cap(today.data.start.name)} → {cap(today.data.goal.name)}
              </Text>
              <Text variant="mono">par {today.data.par}</Text>
            </View>
          </View>
        ) : (
          <LoadState {...today} />
        )}
        <Button label="Coming next" disabled />
      </Card>

      <Card>
        <Text variant="kicker">Browse</Text>
        <Text variant="heading">Explore</Text>
        <Text variant="muted">
          Pick anything and see what it takes and what it leads to. Follow a thread as far as you like.
        </Text>
        <Button label="Start exploring" onPress={() => router.navigate('/explore')} />
      </Card>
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
  today: { flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 6 },
  arrow: { fontSize: 20 },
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
