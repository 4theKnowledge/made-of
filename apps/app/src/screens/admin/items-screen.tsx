import type * as Contract from '@made-of/contract';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { z } from 'zod';

import { Card } from '@/components/card';
import { ItemTile } from '@/components/item-tile';
import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { SearchField } from '@/components/search-field';
import { Text } from '@/components/text';
import { Spacing, TierName } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { adminGet } from '@/lib/admin';
import { kindLabel } from '@/lib/taxonomy';
import { useFetch } from '@/lib/use-fetch';
import { PageHead } from '@/screens/account/page-parts';

import { cap, fmtWhen, Tag } from './queue-parts';

type Row = z.infer<typeof Contract.ReviewItemRow>;
type List = z.infer<(typeof Contract.ReviewItemsList)['response']>;

/** Rows per search (the route caps at 200). */
const LIMIT = 50;

/** Wait this long after the last keystroke before asking the server. */
const DEBOUNCE_MS = 250;

/**
 * Quick item edits, the list (runbook Phase 4b step 4, T-0605): every item,
 * any status, most recently changed first, with a search by name or slug
 * (GET /api/admin/items?q=, the web admin's own route). Tap one to edit its
 * quick fields. Read fresh each time, never stored on the device.
 */
export function ItemsScreen() {
  const c = useTheme();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [q]);
  const f = useFetch(
    () => adminGet<List>(`/api/admin/items?limit=${LIMIT}${query ? `&q=${encodeURIComponent(query)}` : ''}`).then((r) => r.items),
    [query],
  );
  const open = (row: Row) => router.push({ pathname: '/admin/items/[id]', params: { id: row.id } });

  return (
    <Screen onRefresh={f.retry} refreshing={f.refreshing}>
      <PageHead
        kicker="Admin · Items"
        title="Quick item edits"
        intro="Find an item and change its name, status, tier, kind, tags or fact. Links and recipes are edited on the website."
      />
      <View style={{ gap: Spacing.three }}>
        <SearchField
          value={q}
          onChangeText={setQ}
          placeholder="Search items by name…"
          onSubmitEditing={() => {
            // Go opens the best match (design spec section 6).
            const rows = f.data ?? [];
            const needle = q.trim().toLowerCase();
            const best =
              rows.find((r) => r.name === needle) ?? rows.find((r) => r.name.startsWith(needle)) ?? rows.find((r) => r.name.includes(needle));
            if (needle && best) open(best);
          }}
        />
        {!f.data ? (
          <LoadState loading={f.loading} error={f.error} retry={f.retry} />
        ) : f.data.length === 0 ? (
          <Card>
            <Text variant="muted">No items match “{query}”.</Text>
          </Card>
        ) : (
          <>
            <Text variant="muted" style={{ fontSize: 12 }}>
              {query ? `Matches for “${query}”` : 'Recently changed'}
              {f.data.length >= LIMIT ? ` · first ${LIMIT}` : ''}
            </Text>
            <View style={[styles.list, { borderColor: c.line }]}>
              {f.data.map((r) => (
                <ItemRow key={r.id} row={r} onPress={() => open(r)} />
              ))}
            </View>
          </>
        )}
      </View>
    </Screen>
  );
}

function ItemRow({ row, onPress }: { row: Row; onPress: () => void }) {
  const c = useTheme();
  const name = cap(row.name);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${TierName[row.tier]}, ${row.status}`}
      accessibilityHint="Opens the quick editor"
      style={({ pressed }) => [styles.row, { borderColor: c.line, backgroundColor: pressed ? c.soft : c.surface }]}>
      <ItemTile name={row.name} tier={row.tier} symbol={null} kind={row.kind} size="xs" />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={1} style={styles.name}>
          {name}
        </Text>
        <Text variant="mono" numberOfLines={1} style={{ fontSize: 11, lineHeight: 14 }}>
          {TierName[row.tier]} · {row.subkindLabel ?? kindLabel(row.kind)} · {fmtWhen(row.updatedAt)}
        </Text>
      </View>
      {row.isCanary && <Tag label="canary" tone={c.warn} />}
      <Tag label={row.status} tone={row.status === 'live' ? c.good : row.status === 'review' ? c.accent : undefined} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  list: { borderTopWidth: StyleSheet.hairlineWidth },
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: Spacing.three,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  name: { fontSize: 15, lineHeight: 19 },
});
