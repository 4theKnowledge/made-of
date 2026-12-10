import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { Card } from '@/components/card';
import { Btn } from '@/components/feedback-sheet';
import { ItemTile } from '@/components/item-tile';
import { Text } from '@/components/text';
import { Fonts } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api } from '@/lib/api';
import { useFetch } from '@/lib/use-fetch';

/** The web 404's familiar items, in its order; any that aren't live are skipped, six at most. */
const POPULAR = ['water', 'steel', 'bread', 'pencil', 'smartphone', 'tree', 'internet', 'gold'];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * An item that isn't live (or a code that never was): the web's 404
 * (src/app/not-found.tsx) word for word: eyebrow, heading, the "pick up a
 * thread" line, familiar items to start from (from the Directory list,
 * names and tiles only, which Explore has usually cached), then the modes.
 */
export function NotOnTheMap() {
  const c = useTheme();
  const dir = useFetch(() => api.directory(), []);
  const bySlug = new Map((dir.data ?? []).map((e) => [e.slug, e]));
  const picks = POPULAR.flatMap((s) => bySlug.get(s) ?? []).slice(0, 6);
  return (
    <>
      <View style={{ gap: 6 }}>
        <Text variant="kicker">404</Text>
        <Text variant="title" accessibilityRole="header">
          That page isn’t on the map.
        </Text>
        <Text variant="muted" style={{ fontSize: 15, lineHeight: 22 }}>
          Maybe a typo, maybe something that doesn’t exist here yet. Pick up a thread from one of these, or play today’s puzzle.
        </Text>
      </View>
      {picks.length > 0 && (
        <Card>
          <Text variant="heading" accessibilityRole="header">
            Start somewhere familiar
          </Text>
          <View style={styles.chips}>
            {picks.map((it) => (
              <Pressable
                key={it.code}
                onPress={() => router.replace({ pathname: '/item/[code]', params: { code: it.code } })}
                accessibilityRole="link"
                accessibilityLabel={cap(it.name)}
                style={({ pressed }) => [styles.chip, { borderColor: c.ink, backgroundColor: pressed ? c.soft : c.surface }]}>
                <ItemTile name={it.name} tier={it.tier} symbol={it.symbol} kind={it.kind} px={24} flat />
                <Text style={styles.chipText}>{cap(it.name)}</Text>
              </Pressable>
            ))}
          </View>
        </Card>
      )}
      <Card>
        <Text variant="heading" accessibilityRole="header">
          Or try a mode
        </Text>
        <View style={styles.chips}>
          <Btn primary label="Play Combine" onPress={() => router.navigate({ pathname: '/combine', params: { mode: 'endless', theme: 'everything' } })} />
          <Btn label="Today’s Link" onPress={() => router.navigate('/link')} />
          <Btn label="Explore" onPress={() => router.navigate('/explore')} />
        </View>
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1.5, borderRadius: 3, paddingLeft: 6, paddingRight: 12, minHeight: 44 },
  chipText: { fontFamily: Fonts.medium, fontSize: 15 },
});
