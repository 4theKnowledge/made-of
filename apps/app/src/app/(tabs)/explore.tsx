import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { ItemChip } from '@/components/item-tile';
import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { Border, Fonts } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, type SearchResult } from '@/lib/api';
import { useFetch } from '@/lib/use-fetch';

const STARTERS = ['bread', 'glass', 'smartphone', 'water', 'steel', 'paper'];

export default function ExploreScreen() {
  const c = useTheme();
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  // Debounce typing; state is set from the timer, not the effect body.
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 200);
    return () => clearTimeout(t);
  }, [q]);
  const search = useFetch(() => (term.length < 2 ? Promise.resolve<SearchResult[]>([]) : api.search(term)), [term]);
  const results = search.data ?? [];

  return (
    <Screen onRefresh={search.retry} refreshing={search.refreshing}>
      <View style={{ gap: 6 }}>
        <Text variant="title">Explore</Text>
        <Text variant="muted">Find anything and see what it takes and what it leads to.</Text>
      </View>
      <TextInput
        value={q}
        onChangeText={setQ}
        placeholder="Find something…"
        placeholderTextColor={c.muted}
        autoCapitalize="none"
        autoCorrect={false}
        clearButtonMode="while-editing"
        returnKeyType="search"
        accessibilityLabel="Search items"
        style={[styles.input, { borderColor: c.ink, color: c.ink, backgroundColor: c.surface }]}
      />
      {q.trim().length < 2 ? (
        <View style={styles.starters}>
          {STARTERS.map((s) => (
            <Pressable
              key={s}
              onPress={() => setQ(s)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.starter, { borderColor: c.line, backgroundColor: pressed ? c.soft : c.surface }]}>
              <Text style={{ fontFamily: Fonts.medium }}>{s}</Text>
            </Pressable>
          ))}
        </View>
      ) : search.error || search.loading ? (
        <LoadState {...search} />
      ) : results.length === 0 ? (
        <Text variant="muted">Nothing called that yet.</Text>
      ) : (
        <View>
          {results.map((r) => (
            <ItemChip
              key={r.code}
              name={r.name}
              tier={r.tier}
              kind={r.kind}
              symbol={r.symbol}
              onPress={() => router.push({ pathname: '/item/[code]', params: { code: r.code } })}
            />
          ))}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  input: { borderWidth: Border.width, borderRadius: Border.radius, paddingHorizontal: 14, minHeight: 48, fontSize: 16, fontFamily: Fonts.body },
  starters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  starter: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, minHeight: 40, justifyContent: 'center' },
});
