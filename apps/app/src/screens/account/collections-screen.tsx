import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Card } from '@/components/card';
import { ItemTile } from '@/components/item-tile';
import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { Border, Fonts, TierName, type Tier } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, type CollectionItem, type CollectionScope } from '@/lib/api';
import { primeItemPictograms } from '@/lib/pictograms';
import { kindLabel } from '@/lib/taxonomy';
import { useSession } from '@/lib/session';
import { useFetch } from '@/lib/use-fetch';
import { fmtDay, Grid, PageHead, playCombine, SignedOutNote, Stat } from '@/screens/account/page-parts';
import { groupBySubkind } from '@/screens/combine/core';

const TIERS: Tier[] = ['F', 'N', 'M', 'C', 'P', 'S'];
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/**
 * The web's /account/collections (D12): the page head, then Endless and
 * Daily, each with its total, the six tier counts and every discovered
 * item, newest first or by kind and sub-kind (T-0813). Data from GET /api/account/collections, the loader
 * the web page renders too; live items only.
 */
export function CollectionsScreen() {
  const user = useSession().user;
  const f = useFetch(() => (user ? api.accountCollections() : Promise.resolve(null)), [user?.id ?? null]);

  // Each item's own pictogram came with the page: seed the tile cache so a
  // long grid doesn't ask once per tile.
  useEffect(() => {
    if (f.data) primeItemPictograms([...f.data.endless.items, ...f.data.daily.items]);
  }, [f.data]);

  const nothingYet = f.data && f.data.endless.total === 0 && f.data.daily.total === 0;

  return (
    <Screen onRefresh={user ? f.retry : undefined} refreshing={f.refreshing}>
      <PageHead
        kicker="Account · Collections"
        title="Your collections"
        intro="Everything you’ve discovered in Combine. Endless is shared across every endless theme; Daily is its own pool so each day starts fair."
      />
      {!user ? (
        <SignedOutNote what="your collections" />
      ) : !f.data ? (
        <LoadState loading={f.loading} error={f.error} retry={f.retry} />
      ) : nothingYet ? (
        <Card>
          <Text variant="muted">
            No discoveries yet. Play{' '}
            <Text variant="link" onPress={playCombine}>
              Combine
            </Text>{' '}
            and anything you find will show up here.
          </Text>
        </Card>
      ) : (
        <>
          <ScopeSection label="Endless" hint="Shared across endless themes." scope={f.data.endless} />
          <ScopeSection label="Daily" hint="Separate pool for the daily puzzle." scope={f.data.daily} />
        </>
      )}
    </Screen>
  );
}

type Order = 'newest' | 'kind';

/** A scope's items by kind, then sub-kind (T-0813), newest first inside each. */
function byKind(items: CollectionItem[]) {
  const kinds = new Map<string, CollectionItem[]>();
  for (const it of items) kinds.set(it.kind, [...(kinds.get(it.kind) ?? []), it]);
  return [...kinds.entries()]
    .sort(([a], [b]) => kindLabel(a).localeCompare(kindLabel(b)))
    .map(([kind, list]) => {
      const bySlug = Object.fromEntries(list.map((it) => [it.slug, it]));
      return { kind, groups: groupBySubkind(list.map((it) => it.slug), bySlug).map((g) => ({ ...g, items: g.ids.map((id) => bySlug[id]) })) };
    });
}

function ScopeSection({ label, hint, scope }: { label: string; hint: string; scope: CollectionScope }) {
  const c = useTheme();
  const [order, setOrder] = useState<Order>('newest');
  return (
    <Card style={{ gap: 14 }}>
      <View style={styles.head}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="heading" accessibilityRole="header">
            {label}
          </Text>
          <Text variant="muted" style={{ fontSize: 13 }}>
            {hint}
          </Text>
        </View>
        <Text style={styles.total} accessibilityLabel={`${scope.total} discovered`}>
          {scope.total}
          <Text style={{ color: c.muted, fontSize: 13, fontFamily: Fonts.mono }}> discovered</Text>
        </Text>
      </View>
      {scope.total === 0 ? (
        <Text variant="muted">Nothing in this collection yet.</Text>
      ) : (
        <>
          <Grid columns={3}>
            {TIERS.map((t) => (
              <Stat key={t} label={TierName[t]} value={String(scope.byTier[t])} small />
            ))}
          </Grid>
          <View style={styles.order} accessibilityRole="tablist">
            <Text variant="muted" style={{ fontSize: 12 }}>
              Show
            </Text>
            {(['newest', 'kind'] as const).map((k) => (
              <Pressable key={k} onPress={() => setOrder(k)} accessibilityRole="tab" accessibilityState={{ selected: order === k }} hitSlop={6}>
                <Text style={{ fontFamily: order === k ? Fonts.bold : Fonts.body, fontSize: 12.5, color: order === k ? c.ink : c.muted }}>
                  {k === 'newest' ? 'Newest' : 'By kind'}
                </Text>
              </Pressable>
            ))}
          </View>
          {order === 'newest' ? (
            <View style={styles.items}>
              {scope.items.map((it) => (
                <ItemCell key={it.slug} item={it} />
              ))}
            </View>
          ) : (
            byKind(scope.items).map(({ kind, groups }) => (
              <View key={kind} style={{ gap: 8 }}>
                <View style={styles.kindHead}>
                  <Text style={{ fontFamily: Fonts.bold }} accessibilityRole="header">
                    {kindLabel(kind)}
                  </Text>
                  <Text variant="mono" style={{ fontSize: 12 }}>
                    {groups.reduce((n, g) => n + g.items.length, 0)}
                  </Text>
                </View>
                {groups.map((g) => {
                  const heading = g.label ?? (groups.length > 1 ? 'Other' : null);
                  return (
                    <View key={g.subkind ?? '-'} style={{ gap: 6 }}>
                      {heading ? (
                        <Text style={[styles.subHead, { color: c.muted }]}>
                          {heading} · {g.items.length}
                        </Text>
                      ) : null}
                      <View style={styles.items}>
                        {g.items.map((it) => (
                          <ItemCell key={it.slug} item={it} />
                        ))}
                      </View>
                    </View>
                  );
                })}
              </View>
            ))
          )}
        </>
      )}
    </Card>
  );
}

function ItemCell({ item }: { item: CollectionItem }) {
  const c = useTheme();
  const name = cap(item.name);
  const day = fmtDay(item.firstFoundAt);
  const code = item.code;
  return (
    <Pressable
      disabled={!code}
      onPress={() => code && router.push({ pathname: '/item/[code]', params: { code } })}
      accessibilityRole="link"
      accessibilityLabel={`${name}, found ${day}`}
      style={({ pressed }) => [styles.cell, { borderColor: c.line, backgroundColor: pressed ? c.soft : c.surface }]}>
      <ItemTile name={item.name} tier={item.tier} symbol={item.symbol} kind={item.kind} size="sm" />
      <Text numberOfLines={2} style={styles.cellName}>
        {name}
      </Text>
      <Text variant="mono" style={{ fontSize: 11, lineHeight: 14 }}>
        {day}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  total: { fontFamily: Fonts.monoMedium, fontSize: 22, lineHeight: 28 },
  items: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  order: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  kindHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 4 },
  subHead: { fontFamily: Fonts.bold, fontSize: 11.5, letterSpacing: 0.4, textTransform: 'uppercase' },
  cell: {
    width: '30.5%',
    flexGrow: 0,
    alignItems: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderWidth: Border.width,
    borderRadius: 3,
    minHeight: 110,
  },
  cellName: { fontFamily: Fonts.bold, fontSize: 13, lineHeight: 16, textAlign: 'center' },
});
