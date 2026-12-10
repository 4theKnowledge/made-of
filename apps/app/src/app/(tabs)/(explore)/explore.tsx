import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, type TextInputInstance } from 'react-native';

import { ItemChip } from '@/components/item-tile';
import { LoadState } from '@/components/load-state';
import { SearchField } from '@/components/search-field';
import { Screen } from '@/components/screen';
import { refreshBanner, SiteBanner } from '@/components/site-banner';
import { Text } from '@/components/text';
import { Fonts } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, type SearchResult } from '@/lib/api';
import { useFetch } from '@/lib/use-fetch';

const STARTERS = ['bread', 'glass', 'smartphone', 'water', 'steel', 'paper'];

export default function ExploreScreen() {
  const c = useTheme();
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  // Play's search field links here with `focus` set (a fresh value per
  // tap), so landing in Explore puts the cursor in the same field.
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  const input = useRef<TextInputInstance>(null);
  useEffect(() => {
    if (!focus) return;
    const t = setTimeout(() => input.current?.focus(), 50);
    return () => clearTimeout(t);
  }, [focus]);
  // Debounce typing; state is set from the timer, not the effect body.
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 200);
    return () => clearTimeout(t);
  }, [q]);
  const search = useFetch(() => (term.length < 2 ? Promise.resolve<SearchResult[]>([]) : api.search(term)), [term]);
  const results = search.data ?? [];

  return (
    <Screen
      onRefresh={() => {
        search.retry();
        void refreshBanner();
      }}
      refreshing={search.refreshing}>
      <SiteBanner />
      <View style={{ gap: 6 }}>
        <Text variant="title">Explore</Text>
        <Text variant="muted">Pick anything and see what it takes and what it leads to. Follow a thread as far as you like.</Text>
      </View>
      <SearchField ref={input} value={q} onChangeText={setQ} />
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
        <Text variant="muted">No matches for “{q.trim()}”.</Text>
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
  starters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  starter: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, minHeight: 40, justifyContent: 'center' },
});
