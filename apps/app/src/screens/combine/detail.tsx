import { BottomSheet, RNHostView } from '@expo/ui';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { Text } from '@/components/text';
import { Fonts, TierFill, TileInk, type Palette } from '@/constants/theme';
import { haptic } from '@/lib/haptics';

import { combineRunApi, type Book, type CardEvidence, type CatalogItem, type ItemDetail } from './api';
import { Chip, RecipeChip } from './chips';
import { groupBySubkind, kindName } from './core';
import { EvidenceToggle, EvidenceView, type EvidenceState } from './evidence-view';
import { cap } from './format';
import { ReactionButtons } from './reactions';
import { CbButton, COACH, HELPER_ICON, Sheet, SheetHeader, useSheetCoach } from './sheets';
import { tierStyle, useTileLook } from './look';
import { LookOverlay, TileFace } from './tile';

/**
 * The detail card and the collection book (T-0557), the web's DetailCard
 * and CollectionBook in the same order: identity, fact, how it's made,
 * what it goes into, then the actions. The server decides what's shown
 * (only what the player has found, D14); these only draw it.
 */

/** Promote has no helper icon: an arrow up a level (24-unit strokes). */
const PROMOTE_ICON = 'M12 19V6M6 11l6-6 6 6M6 20h12';

export interface TileAction {
  key: string;
  label: string;
  /** Uses left, or null for a free action (Promote). */
  count: number | null;
  onPress: () => void;
}

export function ItemDetailSheet({
  open,
  onClose,
  detail,
  items,
  colors,
  onItem,
  onExplore,
  onRetry,
  signedIn,
  onReport,
  onSignIn,
  actions,
  loadEvidence,
}: {
  open: boolean;
  onClose: () => void;
  detail: { id: string; data: ItemDetail | null; error: boolean } | null;
  items: ReadonlyMap<string, CatalogItem>;
  colors: Palette;
  /** Open another item's card (a recipe part or a "goes into" output). */
  onItem: (id: string) => void;
  /** Open the item page in this tab (D19). */
  onExplore: (code: string) => void;
  onRetry: () => void;
  signedIn: boolean;
  /** Open the feedback sheet with a report seeded, as the web does. */
  onReport: (payload: Record<string, unknown>) => void;
  onSignIn: () => void;
  /** What the player can do to this tile, when the card was opened from a
   *  board tile (T-0628). Each closes the card and plays the action. */
  actions?: TileAction[];
  /** The card's Evidence view for an item (T-0762); null in the tutorial. */
  loadEvidence?: ((id: string) => Promise<CardEvidence>) | null;
}) {
  const d = detail?.data ?? null;
  // How it's made, or its evidence (T-0762): per card, fetched when asked for.
  const [viewFor, setViewFor] = useState<{ id: string; view: 'made' | 'evidence' } | null>(null);
  const view = viewFor && viewFor.id === detail?.id ? viewFor.view : 'made';
  // Only the open card's: what's withheld changes as the player finds more.
  const [evidence, setEvidence] = useState<{ id: string; state: EvidenceState } | null>(null);
  const fetchEvidence = (id: string) => {
    if (!loadEvidence) return;
    setEvidence({ id, state: { data: null, error: false } });
    loadEvidence(id).then(
      (data) => setEvidence((cur) => (cur?.id === id ? { id, state: { data, error: false } } : cur)),
      () => setEvidence((cur) => (cur?.id === id ? { id, state: { data: null, error: true } } : cur)),
    );
  };
  const showView = (v: 'made' | 'evidence') => {
    if (!detail) return;
    haptic('pick');
    setViewFor({ id: detail.id, view: v });
    if (v === 'evidence' && (evidence?.id !== detail.id || evidence.state.error)) fetchEvidence(detail.id);
  };
  const canEvidence = !!loadEvidence && !!d && d.known && !d.item.id.startsWith('tut-');
  const head = d ? d.item : detail ? items.get(detail.id) : undefined;
  const label = head ? cap(head.name) : 'Item';
  const [pickerFor, setPickerFor] = useState<{ id: string; action: 'down' | 'report' } | null>(null);
  // Only for the card it was opened on.
  const picker = pickerFor && pickerFor.id === detail?.id && open ? pickerFor.action : null;
  const setPicker = (a: 'down' | 'report' | null) => setPickerFor(a && detail ? { id: detail.id, action: a } : null);
  const [rxVersion, setRxVersion] = useState(0);
  // The web's ReactionTargetPicker: a thumbs-down or a report first asks
  // whether it's about the item or one of its recipes.
  const pick = (d: ItemDetail, row: ItemDetail['recipes'][number] | null) => {
    const action = picker;
    setPicker(null);
    if (action === 'down') {
      void (row ? combineRunApi.react('recipe', row.recipeId!, -1) : combineRunApi.react('item', d.item.id, -1))
        .catch(() => {})
        .then(() => setRxVersion((n) => n + 1));
    } else if (row) {
      onReport({ category: 'recipe_wrong', itemId: d.item.id, recipeInputs: row.all.map((p) => items.get(p)?.name ?? p), itemName: d.item.name });
    } else {
      onReport({ category: 'item_wrong', itemId: d.item.id, recipeInputs: [d.item.name], itemName: d.item.name });
    }
  };
  // The web's mastery: recipes made of those the player can see.
  const mastery = d && d.known && d.recipes.length ? { made: d.recipes.filter((r) => r.made).length, available: d.recipes.length, mastered: d.recipes.every((r) => r.made) } : null;
  // The web's DetailCard, same order: tile and kind, name, reactions, fact,
  // how it's made, what it goes into, then the way back.
  return (
    <Sheet open={open} onClose={onClose} colors={colors} label={label} coach={COACH.detail}>
      <View style={styles.center}>
        {canEvidence ? (
          <View style={styles.evidenceBtn}>
            <EvidenceToggle on={view === 'evidence'} onPress={() => showView(view === 'evidence' ? 'made' : 'evidence')} colors={colors} />
          </View>
        ) : null}
        {head ? (
          <>
            <View testID="combine-detail">
              <TileFace item={head} size={64} label={false} style={styles.hdTile} />
              <View style={[styles.kind, { backgroundColor: colors.ink }]}>
                <Text style={[styles.kindText, { color: colors.bg }]}>{kindName(head)}</Text>
              </View>
              {mastery?.mastered ? (
                <View style={[styles.hdMastered, { backgroundColor: colors.good }]} accessibilityLabel="Mastered">
                  <Text style={{ fontSize: 13, lineHeight: 16, color: '#fff' }}>◆</Text>
                </View>
              ) : mastery && mastery.available > 1 && mastery.made > 0 ? (
                <View style={[styles.kind, styles.kindMastery, { backgroundColor: colors.ink }]} accessibilityLabel={`${mastery.made} of ${mastery.available} recipes made`}>
                  <Text style={[styles.kindText, { color: colors.bg }]}>
                    {mastery.made}/{mastery.available} recipes
                  </Text>
                </View>
              ) : null}
            </View>
            <Text style={[styles.name, { color: colors.ink }]}>{label}</Text>
          </>
        ) : null}
        {actions && actions.length ? (
          <View style={styles.actions} accessibilityLabel="Do to this tile" testID="combine-detail-actions">
            {actions.map((a) => {
              // The Helpers sheet's icons with their charges, sized as the
              // reaction buttons below (T-0763; was labelled buttons,
              // T-0661). Promote is the filled one.
              const primary = a.key === 'promote';
              const ink = primary ? colors.bg : colors.ink;
              const d = a.key === 'promote' ? PROMOTE_ICON : HELPER_ICON[a.key as keyof typeof HELPER_ICON];
              return (
                <Pressable
                  key={a.key}
                  onPress={a.onPress}
                  testID={`combine-detail-${a.key}`}
                  accessibilityRole="button"
                  accessibilityLabel={a.count != null ? `${a.label}, ${a.count} left` : a.label}
                  hitSlop={6}
                  style={({ pressed }) => [
                    styles.action,
                    { borderColor: colors.ink, backgroundColor: primary ? colors.ink : pressed ? colors.soft : 'transparent' },
                  ]}>
                  {d ? (
                    <Svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke={ink} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
                      <Path d={d} />
                    </Svg>
                  ) : (
                    <Text style={[styles.actionCount, { color: ink }]}>{a.label}</Text>
                  )}
                  {a.count != null ? <Text style={[styles.actionCount, { color: ink }]}>{a.count}</Text> : null}
                </Pressable>
              );
            })}
          </View>
        ) : null}
        {d && !d.item.id.startsWith('tut-') ? (
          <ReactionButtons
            target="item"
            id={d.item.id}
            signedIn={signedIn}
            colors={colors}
            labels
            version={rxVersion}
            onDownPick={() => setPicker('down')}
            onReport={() => setPicker('report')}
            onSignInNeeded={onSignIn}
          />
        ) : null}
        {d && picker ? (
          <View style={[styles.picker, { borderColor: colors.ink, backgroundColor: colors.surface }]} accessibilityLabel="What are you rating?">
            <Text style={[styles.pickerK, { color: colors.muted }]}>{picker === 'down' ? 'What’s off?' : 'Report what?'}</Text>
            <Pressable
              onPress={() => pick(d, null)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.pickerOpt, { borderColor: colors.line, backgroundColor: pressed ? colors.soft : 'transparent' }]}>
              <TileFace item={d.item} size={28} label={false} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: Fonts.bold, color: colors.ink }}>This item</Text>
                <Text style={{ fontSize: 12, color: colors.muted }}>{cap(d.item.name)}</Text>
              </View>
            </Pressable>
            {d.recipes
              .filter((r) => r.recipeId)
              .map((r) => (
                <Pressable
                  key={r.recipeId!}
                  onPress={() => pick(d, r)}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.pickerOpt, { borderColor: colors.line, backgroundColor: pressed ? colors.soft : 'transparent' }]}>
                  <View style={styles.pickerRecipe}>
                    {r.all.map((p, k) => {
                      const it = items.get(p);
                      return it ? (
                        <View key={`${p}-${k}`} style={styles.pickerRecipe}>
                          {k > 0 ? <Text style={{ fontFamily: Fonts.bold, color: colors.ink }}>+</Text> : null}
                          <TileFace item={it} size={22} label={false} />
                        </View>
                      ) : null;
                    })}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontFamily: Fonts.bold, color: colors.ink }}>This recipe</Text>
                    <Text style={{ fontSize: 12, color: colors.muted }}>{r.all.map((p) => cap(items.get(p)?.name ?? p)).join(' + ')}</Text>
                  </View>
                </Pressable>
              ))}
            <Pressable onPress={() => setPicker(null)} accessibilityRole="button" hitSlop={8} style={{ alignSelf: 'center', paddingVertical: 4 }}>
              <Text style={{ fontFamily: Fonts.mono, fontSize: 12, color: colors.muted, textDecorationLine: 'underline' }}>Cancel</Text>
            </Pressable>
          </View>
        ) : null}
        {detail?.error ? (
          <View style={{ gap: 8, alignSelf: 'stretch' }}>
            <Text variant="muted" style={{ textAlign: 'center' }}>
              Couldn’t load this item.
            </Text>
            <CbButton label="Try again" onPress={onRetry} colors={colors} />
          </View>
        ) : !d ? (
          <ActivityIndicator color={colors.muted} style={{ marginVertical: 16 }} />
        ) : (
          <>
            {d.item.fact ? <Text style={[styles.fact, { color: colors.ink }]}>{d.item.fact}</Text> : null}
            {canEvidence && view === 'evidence' ? (
              <EvidenceView
                state={evidence?.id === d.item.id ? evidence.state : null}
                out={d.item.id}
                items={withSelf(items, d)}
                colors={colors}
                onItem={onItem}
                onRetry={() => fetchEvidence(d.item.id)}
              />
            ) : d.recipes.length > 0 ? (
              d.recipes.map((r) => (
                <View
                  key={r.all.join('+')}
                  style={[
                    styles.recipe,
                    r.used && { borderColor: colors.accent, backgroundColor: colors.soft },
                    !r.made && { opacity: 0.75 },
                  ]}
                  accessibilityLabel={r.used ? 'Made from (used this game)' : r.made ? 'Made from (made before)' : 'Made from (not yet made)'}>
                  <RecipeChip center scroll parts={r.all} out={d.item.id} items={withSelf(items, d)} colors={colors} onItem={onItem} />
                </View>
              ))
            ) : d.lore && d.lore.length > 0 ? (
              <RecipeChip center scroll parts={d.lore} out={d.item.id} items={withSelf(items, d)} colors={colors} />
            ) : !d.item.fact ? (
              <Text style={[styles.fact, { color: colors.ink }]}>{d.known ? 'A raw thing.' : 'You haven’t made this yet.'}</Text>
            ) : null}
            {!(canEvidence && view === 'evidence') && (d.goesInto.length > 0 || d.goesIntoMore > 0) ? (
              <View style={[styles.goes, { marginTop: 4 }]} accessibilityLabel="Goes into">
                <Text style={{ fontFamily: Fonts.bold, fontSize: 12.5, color: colors.ink, marginRight: 6 }}>Goes into:</Text>
                {d.goesInto.map((o) => {
                  const it = items.get(o);
                  return it ? <Chip key={o} item={it} colors={colors} onPress={() => onItem(o)} /> : null;
                })}
                {d.goesIntoMore > 0 ? (
                  <View style={[styles.more, { borderColor: colors.ink }]} accessibilityLabel={`${d.goesIntoMore} more to discover`}>
                    <Text variant="mono" style={{ fontSize: 12, color: colors.muted }}>
                      +{d.goesIntoMore}
                    </Text>
                  </View>
                ) : null}
              </View>
            ) : null}
            {/* No Pull here (T-0596): pulling is the Pull helper's pick in History. */}
            <View style={[styles.stack, { marginTop: 12 }]}>
              {d.code ? <CbButton label="Full story in Explore" onPress={() => onExplore(d.code!)} colors={colors} /> : null}
            </View>
          </>
        )}
      </View>
    </Sheet>
  );
}

/** The catalog plus the card's own item, which may not be on the board. */
function withSelf(items: ReadonlyMap<string, CatalogItem>, d: ItemDetail): ReadonlyMap<string, CatalogItem> {
  if (items.has(d.item.id)) return items;
  const m = new Map(items);
  m.set(d.item.id, d.item);
  return m;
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
  const tl = useTileLook();
  const [tab, setTab] = useState<'grid' | 'list'>('grid');
  const [sort, setSort] = useState<SortKey>('recent');
  const b = book?.data ?? null;
  const thisRun = useMemo(() => new Set(b?.thisRun ?? []), [b]);
  const list = useMemo(() => {
    if (!b) return [];
    const ids = Object.keys(b.foundAt).filter((id) => b.items[id]);
    const name = (id: string) => b.items[id]?.name ?? '';
    if (sort === 'alpha') return ids.sort((x, y) => name(x).localeCompare(name(y)));
    // By kind, then sub-kind (T-0813), then name.
    const kindKey = (id: string) => `${b.items[id].kind}\u0000${b.items[id].subkindLabel ?? '\uffff'}\u0000${name(id)}`;
    if (sort === 'kind') return ids.sort((x, y) => kindKey(x).localeCompare(kindKey(y)));
    return ids.sort((x, y) => b.foundAt[y] - b.foundAt[x]);
  }, [b, sort]);
  const pct = b ? Math.round((100 * b.got) / Math.max(1, b.total)) : 0;
  const mastered = b ? Object.values(b.mastery).filter((m) => m.mastered).length : 0;
  const coach = useSheetCoach(COACH.book);
  const insets = useSafeAreaInsets();
  return (
    <BottomSheet isPresented={open} onDismiss={onClose} containerColor={colors.surface} snapPoints={['full']}>
      <RNHostView matchContents={{ vertical: false }}>
        {/* Sized as Sheet sizes its snap-point content (T-0691). No close
            button: a swipe down closes it, like every panel (T-0692). */}
        <View style={{ flexGrow: 1, height: 0 }}>
        <ScrollView contentInsetAdjustmentBehavior="never" contentContainerStyle={[styles.sheet, { paddingBottom: insets.bottom + 32 }]} accessibilityLabel="Collection" testID="combine-book">
          {coach}
          <SheetHeader kicker={b ? `Collection · ${b.theme.name}` : 'Collection'} title="Everything you’ve discovered" colors={colors} />
          {book?.error ? (
            <View style={{ gap: 8 }}>
              <Text variant="muted">Couldn’t load your collection.</Text>
              <CbButton label="Try again" onPress={onRetry} colors={colors} />
            </View>
          ) : !b ? (
            <ActivityIndicator color={colors.muted} style={{ marginVertical: 24 }} />
          ) : (
            <>
              <Text style={[styles.big, { color: colors.ink, textAlign: 'center' }]}>
                {b.got} <Text style={{ fontFamily: Fonts.monoMedium, fontSize: 14, color: colors.muted }}>of {b.total}</Text>
              </Text>
              <View style={[styles.bar, { borderColor: colors.ink, backgroundColor: colors.surface }]}>
                <View style={[styles.barFill, { width: `${pct}%`, backgroundColor: TierFill.N }]} />
              </View>
              {mastered > 0 ? (
                <View style={[styles.masteryPill, { borderColor: colors.good }]} accessibilityLabel={`Mastered: ${mastered}`}>
                  <Text style={{ fontFamily: Fonts.bold, fontSize: 12, color: colors.good }}>◆ {mastered} mastered</Text>
                </View>
              ) : null}
              {!b.signedIn ? (
                <Text variant="muted" style={{ fontSize: 12.5 }}>
                  Sign in to keep your collection across games and devices.
                </Text>
              ) : null}
              <View style={[styles.tabs, { borderColor: colors.ink, backgroundColor: colors.surface }]} accessibilityRole="tablist">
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
                    style={[styles.tab, { backgroundColor: tab === k ? colors.ink : 'transparent' }]}>
                    <Text style={{ fontFamily: Fonts.bold, fontSize: 13, color: tab === k ? colors.bg : colors.ink }}>{t}</Text>
                  </Pressable>
                ))}
              </View>
              {tab === 'list' ? (
                b.got === 0 ? (
                  <Text variant="muted">No discoveries yet. Find combos in a game to fill this list.</Text>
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
                          accessibilityLabel={`${cap(it.name)}${thisRun.has(id) ? ', found this round' : ''}${made ? `, made ${made} this game` : ''}`}
                          style={({ pressed }) => [styles.row, { borderColor: colors.line, backgroundColor: pressed ? colors.soft : 'transparent' }]}>
                          <TileFace item={it} size={36} label={false} />
                          <View style={{ flex: 1 }}>
                            <Text style={{ fontFamily: Fonts.bold, color: colors.ink }}>{cap(it.name)}</Text>
                            <Text variant="muted" style={{ fontSize: 12 }}>
                              {kindName(it)}
                              {thisRun.has(id) ? ' · this round' : ''}
                            </Text>
                          </View>
                          {b.mastery[id]?.mastered ? (
                            <Text accessibilityLabel="Mastered" style={{ fontSize: 12, color: colors.good }}>
                              ◆
                            </Text>
                          ) : b.mastery[id] && b.mastery[id].available > 1 ? (
                            <Text variant="mono" accessibilityLabel={`${b.mastery[id].made} of ${b.mastery[id].available} recipes`} style={{ fontSize: 11, color: colors.muted }}>
                              {b.mastery[id].made}/{b.mastery[id].available}
                            </Text>
                          ) : null}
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
                    {groupBySubkind(k.all, b.items).map((g, _, groups) => {
                      // A kind split into sub-kinds (T-0813): each its own
                      // heading and count; items without one go under "Other".
                      const heading = g.label ?? (groups.length > 1 ? 'Other' : null);
                      return (
                        <View key={g.subkind ?? '-'} style={{ gap: 6 }}>
                          {heading ? (
                            <View style={styles.subRow}>
                              <Text style={[styles.subHead, { color: colors.muted }]}>{heading}</Text>
                              <Text variant="mono" style={{ fontSize: 11, color: colors.muted }}>
                                {g.ids.filter((id) => b.foundAt[id] !== undefined).length}/{g.ids.length}
                              </Text>
                            </View>
                          ) : null}
                          <View style={styles.grid}>
                            {g.ids.map((id) => {
                            const it = b.items[id];
                            if (!it) return null;
                            const at = b.foundAt[id];
                            if (at === undefined) {
                              return (
                                <View key={id} style={[styles.bk, styles.unk, { borderColor: colors.line }]} accessibilityLabel={`${cap(it.name)}, not found yet`}>
                                  <TileFace item={it} size={36} label={false} ink={colors.ink} style={styles.unkPic} />
                                  <Text style={[styles.bkName, { color: colors.muted }]}>?</Text>
                                  <Text style={styles.bkSmall}> </Text>
                                </View>
                              );
                            }
                            const made = b.madeCounts[id] ?? 0;
                            return (
                              <Pressable
                                key={id}
                                onPress={() => onItem(id)}
                                accessibilityRole="button"
                                accessibilityLabel={`${cap(it.name)}${thisRun.has(id) ? ', found this round' : ''}${made ? `, made ${made} time${made === 1 ? '' : 's'} this game` : ''}`}
                                style={[styles.bk, { backgroundColor: tierStyle(tl, it.tier).fill, borderColor: tierStyle(tl, it.tier).edge }, made > 0 && { boxShadow: 'inset 0 0 0 1.5px rgba(17,20,23,0.55)' }]}>
                                <LookOverlay look={tl} tier={it.tier} unit={36} />
                                <TileFace item={it} size={36} label={false} bare style={styles.bkPic} />
                                <Text numberOfLines={1} style={[styles.bkName, { color: tierStyle(tl, it.tier).ink }]}>
                                  {cap(it.name)}
                                </Text>
                                <Text style={[styles.bkSmall, { color: tierStyle(tl, it.tier).ink }]}>{relativeTime(at)}</Text>
                                {thisRun.has(id) ? <View style={[styles.dot, { backgroundColor: colors.accent }]} /> : null}
                                {b.mastery[id]?.mastered ? (
                                  <View style={[styles.masteryBadge, { backgroundColor: colors.good }]}>
                                    <Text style={styles.masteryText}>◆</Text>
                                  </View>
                                ) : b.mastery[id] && b.mastery[id].available > 1 ? (
                                  <View style={[styles.progressBadge, { backgroundColor: colors.ink }]}>
                                    <Text style={[styles.madeText, { color: colors.bg }]}>
                                      {b.mastery[id].made}/{b.mastery[id].available}
                                    </Text>
                                  </View>
                                ) : null}
                                {made > 0 ? (
                                  <View style={[styles.madeBadge, { backgroundColor: colors.ink }]}>
                                    <Text style={[styles.madeText, { color: colors.bg }]}>×{made}</Text>
                                  </View>
                                ) : null}
                              </Pressable>
                            );
                            })}
                          </View>
                        </View>
                      );
                    })}
                  </View>
                ))
              )}
            </>
          )}
        </ScrollView>
        </View>
      </RNHostView>
    </BottomSheet>
  );
}

/** The web's relativeTime: "just now", "5m ago", "3d ago"... */
function relativeTime(foundAt: number): string {
  if (!foundAt) return '—';
  const diff = Date.now() - foundAt;
  if (diff < 60_000) return 'just now';
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks}w ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

const styles = StyleSheet.create({
  // Sized as the labelled reaction buttons (reactions.tsx btnLabeled, T-0763).
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6, marginTop: 4 },
  action: { flexDirection: 'row', gap: 5, height: 32, minWidth: 40, paddingHorizontal: 10, borderWidth: 1.5, borderRadius: 3, alignItems: 'center', justifyContent: 'center' },
  actionCount: { fontFamily: Fonts.mono, fontSize: 12.5 },
  bk: { width: '18.4%', alignItems: 'center', gap: 2, paddingVertical: 4, paddingHorizontal: 2, borderWidth: 1.5, borderRadius: 3 },
  unk: { borderStyle: 'dashed', backgroundColor: 'transparent' },
  unkPic: { borderWidth: 0, boxShadow: 'none', backgroundColor: 'transparent', opacity: 0.22 },
  bkPic: { borderWidth: 0, boxShadow: 'none', backgroundColor: 'transparent' },
  bkName: { fontFamily: Fonts.bold, fontSize: 9.5, lineHeight: 11, textAlign: 'center', maxWidth: '100%' },
  bkSmall: { fontFamily: Fonts.monoMedium, fontSize: 8, lineHeight: 9, opacity: 0.7 },
  masteryBadge: { position: 'absolute', bottom: -6, left: -6, width: 15, height: 15, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  masteryText: { fontSize: 9, lineHeight: 11, color: '#fff' },
  progressBadge: { position: 'absolute', bottom: -6, right: -6, minWidth: 19, height: 14, paddingHorizontal: 3, borderRadius: 7, alignItems: 'center', justifyContent: 'center', opacity: 0.85 },
  masteryPill: { alignSelf: 'center', borderWidth: 1.5, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 1 },
  madeBadge: { position: 'absolute', top: -6, right: -6, minWidth: 19, height: 14, paddingHorizontal: 3, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  madeText: { fontFamily: Fonts.monoMedium, fontSize: 9, lineHeight: 11 },
  sheet: { padding: 20, paddingBottom: 32, gap: 10 },
  center: { alignItems: 'center', gap: 7 },
  // Top right of the card, clear of the centred tile (T-0765).
  evidenceBtn: { position: 'absolute', top: 0, right: 0, zIndex: 1 },
  hdTile: { borderWidth: 2, boxShadow: `3px 3px 0 ${TileInk}` },
  kind: { position: 'absolute', top: -6, right: -8, borderRadius: 3, paddingHorizontal: 5, paddingVertical: 1, boxShadow: `1px 1px 0 ${TileInk}` },
  kindMastery: { top: 16 },
  picker: { alignSelf: 'stretch', gap: 6, borderWidth: 1.5, borderRadius: 4, padding: 10 },
  pickerK: { fontFamily: Fonts.monoMedium, fontSize: 11, letterSpacing: 0.6, textTransform: 'uppercase' },
  pickerOpt: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 4, padding: 8 },
  pickerRecipe: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  hdMastered: { position: 'absolute', bottom: -6, left: -6, width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', boxShadow: `1px 1px 0 ${TileInk}` },
  kindText: { fontFamily: Fonts.bold, fontSize: 8.5, letterSpacing: 0.5, textTransform: 'uppercase' },
  name: { fontFamily: Fonts.bold, fontSize: 24, lineHeight: 27, textAlign: 'center' },
  fact: { marginTop: 2, fontSize: 13.5, lineHeight: 19, textAlign: 'center' },
  recipe: { alignSelf: 'stretch', borderWidth: 2, borderColor: 'transparent', borderRadius: 3, padding: 2 },
  goes: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', columnGap: 6, rowGap: 5 },
  more: { borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 3, paddingHorizontal: 5, minHeight: 29, justifyContent: 'center' },
  stack: { alignSelf: 'stretch', gap: 8 },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  subRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 2 },
  subHead: { fontFamily: Fonts.bold, fontSize: 11.5, letterSpacing: 0.4, textTransform: 'uppercase' },
  big: { fontFamily: Fonts.monoMedium, fontSize: 30, lineHeight: 34 },
  bar: { height: 8, borderWidth: 1.5, borderRadius: 4, overflow: 'hidden' },
  barFill: { height: '100%' },
  tabs: { flexDirection: 'row', gap: 4, padding: 3, borderWidth: 1.5, borderRadius: 4 },
  tab: { flex: 1, alignItems: 'center', borderRadius: 3, paddingHorizontal: 8, paddingVertical: 6 },
  sortRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 6, padding: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  dot: { position: 'absolute', top: -3, right: -3, width: 9, height: 9, borderRadius: 5, borderWidth: 1, borderColor: TileInk },
});
