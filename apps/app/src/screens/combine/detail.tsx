import { BottomSheet, RNHostView } from '@expo/ui';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { Fonts, TierFill, TileInk, type Palette } from '@/constants/theme';

import type { Book, CatalogItem, ItemDetail } from './api';
import { cap } from './format';
import { CbButton, Sheet } from './sheets';
import { TileFace } from './tile';

/**
 * The detail card and the collection book (T-0557), the web's DetailCard
 * and CollectionBook in the same order: identity, fact, how it's made,
 * what it goes into, then the actions. The server decides what's shown
 * (only what the player has found, D14); these only draw it.
 */

/** A small tile and its name, as the web's recipe chip draws each part. */
function Part({ item, colors, onPress }: { item: CatalogItem; colors: Palette; onPress?: () => void }) {
  const body = (
    <View style={styles.part}>
      <TileFace item={item} size={34} label={false} />
      <Text numberOfLines={2} style={[styles.partName, { color: colors.ink }]}>
        {cap(item.name)}
      </Text>
    </View>
  );
  return onPress ? (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={cap(item.name)}>
      {body}
    </Pressable>
  ) : (
    body
  );
}

export function ItemDetailSheet({
  open,
  onClose,
  detail,
  items,
  colors,
  canPull,
  onPull,
  onItem,
  onExplore,
  onRetry,
}: {
  open: boolean;
  onClose: () => void;
  detail: { id: string; data: ItemDetail | null; error: boolean } | null;
  items: ReadonlyMap<string, CatalogItem>;
  colors: Palette;
  /** The run can take a move now (not over, nothing in flight). */
  canPull: boolean;
  onPull: (id: string) => void;
  /** Open another item's card (a recipe part or a "goes into" output). */
  onItem: (id: string) => void;
  /** Open the item page in this tab (D19). */
  onExplore: (code: string) => void;
  onRetry: () => void;
}) {
  const d = detail?.data ?? null;
  const head = d ? d.item : detail ? items.get(detail.id) : undefined;
  const label = head ? cap(head.name) : 'Item';
  return (
    <Sheet open={open} onClose={onClose} colors={colors} label={label}>
      {head ? (
        <View style={[styles.hd, { backgroundColor: TierFill[head.tier] }]} testID="combine-detail">
          <TileFace item={head} size={64} label={false} />
          <View style={{ flex: 1, gap: 4 }}>
            <View style={[styles.kind, { backgroundColor: colors.surface }]}>
              <Text style={styles.kindText}>{cap(head.kind)}</Text>
            </View>
            <Text style={styles.name}>{label}</Text>
          </View>
        </View>
      ) : null}
      {detail?.error ? (
        <View style={{ gap: 8 }}>
          <Text variant="muted">Couldn’t load this item.</Text>
          <CbButton label="Try again" onPress={onRetry} colors={colors} />
        </View>
      ) : !d ? (
        <ActivityIndicator color={colors.muted} style={{ marginVertical: 16 }} />
      ) : (
        <>
          {d.item.fact ? <Text style={{ color: colors.ink, lineHeight: 21 }}>{d.item.fact}</Text> : null}
          {d.recipes.length > 0 ? (
            d.recipes.map((r) => (
              <View
                key={r.all.join('+')}
                style={[styles.chip, { borderColor: r.used ? colors.accent : colors.line, opacity: r.made ? 1 : 0.75 }]}
                accessibilityLabel={r.used ? 'Made from (used this run)' : r.made ? 'Made from (made before)' : 'Made from (not yet made)'}>
                {r.all.map((p, k) => {
                  const it = items.get(p);
                  return it ? (
                    <View key={`${p}-${k}`} style={styles.chipRow}>
                      <Part item={it} colors={colors} onPress={() => onItem(p)} />
                      {k < r.all.length - 1 ? <Text style={[styles.op, { color: colors.muted }]}>+</Text> : null}
                    </View>
                  ) : null;
                })}
                <Text style={[styles.op, { color: colors.muted }]}>=</Text>
                <Part item={d.item} colors={colors} />
                {r.used ? <Text style={[styles.tag, { color: colors.accent }]}>this run</Text> : !r.made ? <Text style={[styles.tag, { color: colors.muted }]}>not made yet</Text> : null}
              </View>
            ))
          ) : d.lore && d.lore.length > 0 ? (
            <View style={[styles.chip, { borderColor: colors.line }]} accessibilityLabel="Made from">
              {d.lore.map((p, k) => {
                const it = items.get(p);
                return it ? (
                  <View key={p} style={styles.chipRow}>
                    <Part item={it} colors={colors} />
                    {k < d.lore!.length - 1 ? <Text style={[styles.op, { color: colors.muted }]}>+</Text> : null}
                  </View>
                ) : null;
              })}
              <Text style={[styles.op, { color: colors.muted }]}>=</Text>
              <Part item={d.item} colors={colors} />
            </View>
          ) : !d.item.fact ? (
            <Text variant="muted">{d.known ? 'A raw thing.' : 'You haven’t made this yet.'}</Text>
          ) : null}
          {d.goesInto.length > 0 || d.goesIntoMore > 0 ? (
            <View style={[styles.chip, { borderColor: colors.line }]} accessibilityLabel="Goes into">
              <Text style={{ fontFamily: Fonts.bold, color: colors.ink, marginRight: 4 }}>Goes into:</Text>
              {d.goesInto.map((o) => {
                const it = items.get(o);
                return it ? <Part key={o} item={it} colors={colors} onPress={() => onItem(o)} /> : null;
              })}
              {d.goesIntoMore > 0 ? (
                <View style={[styles.more, { borderColor: colors.line }]} accessibilityLabel={`${d.goesIntoMore} more to discover`}>
                  <Text variant="mono" style={{ fontSize: 12 }}>
                    +{d.goesIntoMore}
                  </Text>
                </View>
              ) : null}
            </View>
          ) : null}
          {d.pull ? (
            <View style={{ gap: 4 }}>
              <CbButton
                label={`Pull into hold (${d.pull.left} left)`}
                onPress={() => onPull(d.item.id)}
                disabled={d.pull.blocked != null || !canPull}
                colors={colors}
              />
              {d.pull.blocked ? (
                <Text variant="muted" style={{ fontSize: 12 }}>
                  {d.pull.blocked}
                </Text>
              ) : null}
            </View>
          ) : null}
          <View style={styles.buttons}>
            {d.code ? <CbButton label="Full story in Explore" onPress={() => onExplore(d.code!)} colors={colors} /> : null}
            <CbButton label="Back to the game" onPress={onClose} colors={colors} />
          </View>
        </>
      )}
    </Sheet>
  );
}

type SortKey = 'recent' | 'alpha' | 'kind';

/** The collection book: every collectable by kind, finds named, the rest "?". */
export function CollectionSheet({
  open,
  onClose,
  book,
  colors,
  onItem,
  onRetry,
}: {
  open: boolean;
  onClose: () => void;
  book: { data: Book | null; error: boolean } | null;
  colors: Palette;
  onItem: (id: string) => void;
  onRetry: () => void;
}) {
  const [tab, setTab] = useState<'grid' | 'list'>('grid');
  const [sort, setSort] = useState<SortKey>('recent');
  const b = book?.data ?? null;
  const thisRun = useMemo(() => new Set(b?.thisRun ?? []), [b]);
  const list = useMemo(() => {
    if (!b) return [];
    const ids = Object.keys(b.foundAt).filter((id) => b.items[id]);
    const name = (id: string) => b.items[id]?.name ?? '';
    if (sort === 'alpha') return ids.sort((x, y) => name(x).localeCompare(name(y)));
    if (sort === 'kind') return ids.sort((x, y) => (b.items[x].kind + name(x)).localeCompare(b.items[y].kind + name(y)));
    return ids.sort((x, y) => b.foundAt[y] - b.foundAt[x]);
  }, [b, sort]);
  const pct = b ? Math.round((100 * b.got) / Math.max(1, b.total)) : 0;
  return (
    <BottomSheet isPresented={open} onDismiss={onClose} containerColor={colors.surface} snapPoints={['full']}>
      <RNHostView matchContents={{ vertical: false }}>
        <ScrollView contentInsetAdjustmentBehavior="never" contentContainerStyle={styles.sheet} accessibilityLabel="Collection" testID="combine-book">
          <View style={styles.headRow}>
            <Text variant="kicker" style={{ flex: 1 }}>
              Collection{b ? ` · ${b.theme.name}` : ''}
            </Text>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close collection" hitSlop={12}>
              <Text style={{ fontSize: 20, color: colors.muted }}>×</Text>
            </Pressable>
          </View>
          {book?.error ? (
            <View style={{ gap: 8 }}>
              <Text variant="muted">Couldn’t load your collection.</Text>
              <CbButton label="Try again" onPress={onRetry} colors={colors} />
            </View>
          ) : !b ? (
            <ActivityIndicator color={colors.muted} style={{ marginVertical: 24 }} />
          ) : (
            <>
              <Text style={[styles.big, { color: colors.ink }]}>
                {b.got} <Text style={{ fontSize: 16, color: colors.muted }}>of {b.total}</Text>
              </Text>
              <View style={[styles.bar, { borderColor: colors.ink }]}>
                <View style={[styles.barFill, { width: `${pct}%`, backgroundColor: colors.accent }]} />
              </View>
              {!b.signedIn ? (
                <Text variant="muted" style={{ fontSize: 12.5 }}>
                  Sign in to keep your collection across runs and devices.
                </Text>
              ) : null}
              <View style={styles.tabs} accessibilityRole="tablist">
                {(
                  [
                    ['grid', `All (${b.total})`],
                    ['list', `Discoveries (${b.got})`],
                  ] as const
                ).map(([k, t]) => (
                  <Pressable
                    key={k}
                    onPress={() => setTab(k)}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: tab === k }}
                    style={[styles.tab, { borderColor: colors.ink, backgroundColor: tab === k ? colors.ink : colors.surface }]}>
                    <Text style={{ fontFamily: Fonts.bold, fontSize: 13, color: tab === k ? colors.bg : colors.ink }}>{t}</Text>
                  </Pressable>
                ))}
              </View>
              {tab === 'list' ? (
                b.got === 0 ? (
                  <Text variant="muted">No discoveries yet. Find combos in a run to fill this list.</Text>
                ) : (
                  <>
                    <View style={styles.sortRow}>
                      <Text variant="muted" style={{ fontSize: 12 }}>
                        Sort
                      </Text>
                      {(['recent', 'alpha', 'kind'] as const).map((k) => (
                        <Pressable key={k} onPress={() => setSort(k)} accessibilityRole="button" accessibilityState={{ selected: sort === k }} hitSlop={6}>
                          <Text style={{ fontFamily: sort === k ? Fonts.bold : Fonts.body, fontSize: 12.5, color: sort === k ? colors.ink : colors.muted }}>
                            {k === 'recent' ? 'Recent' : k === 'alpha' ? 'A–Z' : 'Kind'}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                    {list.map((id) => {
                      const it = b.items[id];
                      const made = b.madeCounts[id] ?? 0;
                      return (
                        <Pressable
                          key={id}
                          onPress={() => onItem(id)}
                          accessibilityRole="button"
                          accessibilityLabel={`${cap(it.name)}${thisRun.has(id) ? ', found this round' : ''}${made ? `, made ${made} this run` : ''}`}
                          style={({ pressed }) => [styles.row, { borderColor: colors.line, backgroundColor: pressed ? colors.soft : 'transparent' }]}>
                          <TileFace item={it} size={36} label={false} />
                          <View style={{ flex: 1 }}>
                            <Text style={{ fontFamily: Fonts.bold, color: colors.ink }}>{cap(it.name)}</Text>
                            <Text variant="muted" style={{ fontSize: 12 }}>
                              {cap(it.kind)}
                              {thisRun.has(id) ? ' · this round' : ''}
                            </Text>
                          </View>
                          {made ? (
                            <Text variant="mono" style={{ fontSize: 12 }}>
                              ×{made}
                            </Text>
                          ) : null}
                        </Pressable>
                      );
                    })}
                  </>
                )
              ) : (
                b.kinds.map((k) => (
                  <View key={k.kind} style={{ gap: 6 }}>
                    <View style={styles.headRow}>
                      <Text style={{ fontFamily: Fonts.bold, color: colors.ink }}>{cap(k.kind)}</Text>
                      <Text variant="mono" style={{ fontSize: 12 }}>
                        {k.found.length}/{k.total}
                      </Text>
                    </View>
                    <View style={styles.grid}>
                      {k.found.map((id) => {
                        const it = b.items[id];
                        if (!it) return null;
                        return (
                          <Pressable key={id} onPress={() => onItem(id)} accessibilityRole="button" accessibilityLabel={cap(it.name)} style={styles.gridItem}>
                            <TileFace item={it} size={56} />
                            {thisRun.has(id) ? <View style={[styles.dot, { backgroundColor: colors.accent }]} /> : null}
                          </Pressable>
                        );
                      })}
                      {Array.from({ length: k.total - k.found.length }, (_, i) => (
                        <View
                          key={`u${i}`}
                          style={[styles.unknown, { borderColor: colors.line }]}
                          accessible={i === 0}
                          accessibilityLabel={i === 0 ? `${k.total - k.found.length} not found yet` : undefined}>
                          <Text style={{ fontFamily: Fonts.monoMedium, color: colors.muted }}>?</Text>
                        </View>
                      ))}
                    </View>
                  </View>
                ))
              )}
            </>
          )}
        </ScrollView>
      </RNHostView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  sheet: { padding: 20, paddingBottom: 32, gap: 10 },
  hd: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 6, borderWidth: 1.5, borderColor: TileInk },
  kind: { alignSelf: 'flex-start', borderWidth: 1, borderColor: TileInk, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 1 },
  kindText: { fontFamily: Fonts.medium, fontSize: 11, color: TileInk },
  name: { fontFamily: Fonts.bold, fontSize: 22, lineHeight: 26, color: TileInk },
  chip: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, borderWidth: 1.5, borderRadius: 6, padding: 8 },
  chipRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  part: { alignItems: 'center', width: 62, gap: 2 },
  partName: { fontFamily: Fonts.medium, fontSize: 10.5, lineHeight: 13, textAlign: 'center' },
  op: { fontFamily: Fonts.monoMedium, fontSize: 16 },
  tag: { fontFamily: Fonts.medium, fontSize: 11, marginLeft: 'auto' },
  more: { borderWidth: 1, borderStyle: 'dashed', borderRadius: 4, paddingHorizontal: 6, paddingVertical: 4 },
  buttons: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 4 },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  big: { fontFamily: Fonts.monoMedium, fontSize: 36, lineHeight: 40 },
  bar: { height: 8, borderWidth: 1.5, borderRadius: 4, overflow: 'hidden' },
  barFill: { height: '100%' },
  tabs: { flexDirection: 'row', gap: 6 },
  tab: { borderWidth: 1.5, borderRadius: 6, paddingHorizontal: 12, paddingVertical: 8 },
  sortRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 6, padding: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  gridItem: { position: 'relative' },
  dot: { position: 'absolute', top: -3, right: -3, width: 9, height: 9, borderRadius: 5, borderWidth: 1, borderColor: TileInk },
  unknown: { width: 56, height: 56, borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 3, alignItems: 'center', justifyContent: 'center' },
});
