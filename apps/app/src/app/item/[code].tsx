import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Card } from '@/components/card';
import { ItemChip, ItemTile } from '@/components/item-tile';
import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { Border, Fonts, TierName } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, LinkLabel, type ExploreEdge, type LinkType } from '@/lib/api';
import { useFetch } from '@/lib/use-fetch';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const ORDER: LinkType[] = ['f', 'w', 'n', 's', 'e'];

/** One item's neighbourhood: the web bowtie, stacked for a phone. */
export default function ItemScreen() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const view = useFetch(() => api.view(code), [code]);
  const c = useTheme();
  const v = view.data;
  // Recipe-scoped links belong to one recipe; item-level ones (recipeId
  // null) always show. Default to the first recipe, as the web page does.
  const [picked, setPicked] = useState<string | null>(null);
  const recipes = v ? [...v.recipes].sort((a, b) => a.position - b.position) : [];
  const recipeId = picked ?? recipes[0]?.id ?? null;
  const inRecipe = (e: ExploreEdge) => e.recipeId == null || e.recipeId === recipeId;

  return (
    <Screen onRefresh={view.retry} refreshing={view.refreshing}>
      <Stack.Screen options={{ title: v ? cap(v.item.name) : '' }} />
      {!v ? (
        <LoadState {...view} />
      ) : (
        <>
          <View style={styles.hero}>
            <ItemTile name={v.item.name} tier={v.item.tier} symbol={v.item.symbol} kind={v.item.kind} size="lg" />
            <View style={{ flexShrink: 1, gap: 4 }}>
              <Text variant="title">{v.item.name}</Text>
              <Text variant="kicker" style={{ color: c.tierText[v.item.tier] }}>
                {TierName[v.item.tier]} · {v.item.kind}
              </Text>
            </View>
          </View>
          {v.item.fact ? <Text>{v.item.fact}</Text> : null}
          {v.stepsFromBigBang != null && (
            <Text variant="mono">
              {v.stepsFromBigBang} steps from the big bang · {v.ancestorCount} things go into it
            </Text>
          )}
          {recipes.length > 1 && (
            <View style={styles.recipes} accessibilityRole="tablist">
              {recipes.map((r, i) => {
                const on = r.id === recipeId;
                return (
                  <Pressable
                    key={r.id}
                    onPress={() => setPicked(r.id)}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: on }}
                    style={[styles.recipe, { borderColor: c.ink, backgroundColor: on ? c.ink : c.surface }]}>
                    <Text style={{ fontFamily: Fonts.medium, color: on ? c.bg : c.ink }}>{r.label ?? `Recipe ${i + 1}`}</Text>
                  </Pressable>
                );
              })}
            </View>
          )}
          <Groups title="What it takes" edges={v.up.filter(inRecipe)} dir="up" />
          <Groups title="What it leads to" edges={v.down} dir="down" />
        </>
      )}
    </Screen>
  );
}

function Groups({ title, edges, dir }: { title: string; edges: ExploreEdge[]; dir: 'up' | 'down' }) {
  if (edges.length === 0) return null;
  return (
    <Card>
      <Text variant="kicker">{title}</Text>
      {ORDER.map((t) => {
        const group = edges.filter((e) => e.type === t);
        if (group.length === 0) return null;
        return (
          <View key={t} style={{ gap: 2, marginTop: 6 }}>
            <Text variant="mono">{LinkLabel[t][dir]}</Text>
            {group.map((e) => (
              <ItemChip
                key={e.linkCode}
                name={e.item.name}
                tier={e.item.tier}
                kind={e.item.kind}
                symbol={e.item.symbol}
                onPress={() => router.push({ pathname: '/item/[code]', params: { code: e.item.code } })}
              />
            ))}
          </View>
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({
  hero: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  recipes: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  recipe: { borderWidth: Border.width, borderRadius: Border.radius, paddingHorizontal: 14, paddingVertical: 8, minHeight: 40, justifyContent: 'center' },
});
