import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  View,
  type AccessibilityActionEvent,
  type GestureResponderEvent,
  type SectionListData,
  type TextInputInstance,
} from 'react-native';

import { ItemTile } from '@/components/item-tile';
import { LoadState } from '@/components/load-state';
import { SCROLL_UNDER_TAB_BAR, TabBarProbe, useNowPlayingInset, useUnderTabBarInset } from '@/components/now-playing-bar';
import { SafeArea } from '@/components/safe-area';
import { NewTag } from '@/components/new-tag';
import { SearchField } from '@/components/search-field';
import { refreshBanner } from '@/components/site-banner';
import { Text } from '@/components/text';
import { Fonts, Spacing, TierName } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, type DirectoryEntry } from '@/lib/api';
import { haptic } from '@/lib/haptics';
import { useFetch } from '@/lib/use-fetch';

/** Fixed heights, so the letter index can jump without measuring (getItemLayout). */
const ROW_H = 56;
const HEAD_H = 28;
const RAIL_W = 22;
const RAIL_LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''), '#'];

type Section = { key: string; data: DirectoryEntry[] };

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** The web's grouping: by first letter, non-letters under "#", last. */
function sectionsOf(items: DirectoryEntry[]): Section[] {
  const groups = new Map<string, DirectoryEntry[]>();
  for (const e of items) {
    const first = e.name.charAt(0).toUpperCase();
    const key = /^[A-Z]$/.test(first) ? first : '#';
    const list = groups.get(key) ?? [];
    list.push(e);
    groups.set(key, list);
  }
  return Array.from(groups, ([key, data]) => ({ key, data })).sort((a, b) =>
    a.key === '#' ? 1 : b.key === '#' ? -1 : a.key.localeCompare(b.key),
  );
}

/**
 * The Explore tab's root (T-0563): the web's Directory under Explore's
 * title and blurb. Exploring itself happens by moving between item pages,
 * so the tab opens on every item A to Z: one search field that filters the
 * list as you type (a superset of the web's /api/search, which only does
 * name prefix and substring matches, capped at ten), then every item under
 * sticky letter headers: tile, name, tier badge; tap for the item page in
 * this tab. A native letter index runs down the right edge once the head
 * has scrolled away (the web shows its rail on wide screens only). Data
 * from GET /api/items/directory, the loader the web's /directory renders:
 * live items only, never canaries, no links.
 */
export function ExploreScreen() {
  const c = useTheme();
  const f = useFetch(() => api.directory(), []);
  const [filter, setFilter] = useState('');
  const [headH, setHeadH] = useState(0);
  // The letter index shows once the head (title and fields) has scrolled
  // away, so it never sits over the fields.
  const [railShown, setRailShown] = useState(false);
  const list = useRef<SectionList<DirectoryEntry, Section>>(null);
  const dock = useNowPlayingInset();
  const under = useUnderTabBarInset();
  const scrollUnder = SCROLL_UNDER_TAB_BAR && under > 0;
  // Play's search field links here with `focus` set (a fresh value per
  // tap), so landing in Explore puts the cursor in the same field.
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  const input = useRef<TextInputInstance>(null);
  useEffect(() => {
    if (!focus) return;
    list.current?.getScrollResponder()?.scrollTo({ y: 0, animated: false });
    const t = setTimeout(() => input.current?.focus(), 50);
    return () => clearTimeout(t);
  }, [focus]);

  const entries = useMemo(() => f.data ?? [], [f.data]);
  const needle = filter.trim().toLowerCase();
  const visible = useMemo(
    () => (needle ? entries.filter((e) => e.name.toLowerCase().includes(needle)) : entries),
    [entries, needle],
  );
  const sections = useMemo(() => sectionsOf(visible), [visible]);
  // The keyboard's Go opens what the web's search would list first (Enter
  // there picks the top hit): an exact name, else the first name that
  // starts with the text, else the first that contains it.
  const best = needle
    ? (visible.find((e) => e.name.toLowerCase() === needle) ?? visible.find((e) => e.name.toLowerCase().startsWith(needle)) ?? visible[0])
    : undefined;

  // Flat layout in VirtualizedSectionList's order (header, rows, footer per
  // section), offset by the measured list header.
  const layout = useMemo(() => {
    const out: { length: number; offset: number }[] = [];
    let at = headH;
    for (const s of sections) {
      out.push({ length: HEAD_H, offset: at });
      at += HEAD_H;
      for (let i = 0; i < s.data.length; i++) {
        out.push({ length: ROW_H, offset: at });
        at += ROW_H;
      }
      out.push({ length: 0, offset: at });
    }
    return out;
  }, [sections, headH]);

  const jumpTo = (letter: string) => {
    const sectionIndex = sections.findIndex((s) => s.key === letter);
    if (sectionIndex < 0) return;
    list.current?.scrollToLocation({ sectionIndex, itemIndex: 0, viewOffset: 0, animated: false });
  };

  const total = entries.length;
  const header = (
    <View style={styles.head} onLayout={(e) => setHeadH(Math.round(e.nativeEvent.layout.height))}>
      <View style={{ gap: 6 }}>
        <Text variant="title" accessibilityRole="header">
          Explore
        </Text>
        <Text variant="muted">Pick anything and see what it takes and what it leads to. Follow a thread as far as you like.</Text>
      </View>
      <SearchField
        ref={input}
        value={filter}
        onChangeText={setFilter}
        returnKeyType={best ? 'go' : 'done'}
        onSubmitEditing={() => best && router.push({ pathname: '/item/[code]', params: { code: best.code } })}
      />
      {f.data && (
        <Text variant="muted" style={{ fontSize: 12, lineHeight: 16 }}>
          {visible.length === total ? `${total} items, A to Z` : `${visible.length} of ${total} match`}
        </Text>
      )}
    </View>
  );

  const empty = !f.data ? (
    <View style={styles.pad}>
      <LoadState loading={f.loading} error={f.error} retry={f.retry} />
    </View>
  ) : (
    <Text variant="muted" style={[styles.pad, { textAlign: 'center' }]}>
      {needle ? `No items match “${filter.trim()}”.` : 'Nothing to explore yet.'}
    </Text>
  );

  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      <SafeArea edges={scrollUnder ? ['top', 'left', 'right'] : undefined}>
        <View style={styles.fill}>
          <SectionList
            ref={list}
            sections={sections}
            keyExtractor={(it) => it.code}
            ListHeaderComponent={header}
            ListEmptyComponent={empty}
            renderSectionHeader={({ section }) => <LetterHeader section={section} />}
            renderItem={({ item }) => <Row item={item} railed={sections.length > 0} />}
            stickySectionHeadersEnabled
            getItemLayout={(_, index) => ({ index, ...(layout[index] ?? { length: 0, offset: 0 }) })}
            initialNumToRender={16}
            windowSize={11}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentInsetAdjustmentBehavior="never"
            contentContainerStyle={{ paddingBottom: Spacing.six + dock + (scrollUnder ? under : 0) }}
            scrollIndicatorInsets={scrollUnder ? { bottom: under } : undefined}
            onScroll={(e) => {
              const past = headH > 0 && e.nativeEvent.contentOffset.y > headH - 24;
              if (past !== railShown) setRailShown(past);
            }}
            scrollEventThrottle={32}
            refreshControl={
              <RefreshControl
                refreshing={f.refreshing}
                onRefresh={() => {
                  f.retry();
                  void refreshBanner();
                }}
                tintColor={c.muted}
                colors={[c.accent]}
                progressBackgroundColor={c.surface}
              />
            }
          />
          {railShown && sections.length > 0 && (
            <LetterRail available={new Set(sections.map((s) => s.key))} onPick={jumpTo} bottom={scrollUnder ? under + dock : 0} />
          )}
        </View>
      </SafeArea>
      <TabBarProbe />
    </View>
  );
}

function LetterHeader({ section }: { section: SectionListData<DirectoryEntry, Section> }) {
  const c = useTheme();
  return (
    <View
      style={[styles.letter, { backgroundColor: c.soft, borderColor: c.line }]}
      accessibilityRole="header"
      accessibilityLabel={`${section.key === '#' ? 'Other' : section.key}, ${section.data.length} items`}>
      <Text style={[styles.letterText, { color: c.muted }]}>
        {section.key}
        <Text style={{ color: c.muted }}>{`  ${section.data.length}`}</Text>
      </Text>
    </View>
  );
}

function Row({ item, railed }: { item: DirectoryEntry; railed: boolean }) {
  const c = useTheme();
  const name = cap(item.name);
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/item/[code]', params: { code: item.code } })}
      accessibilityRole="link"
      accessibilityLabel={`${name}, ${TierName[item.tier]}${item.isNew ? ', new' : ''}`}
      style={({ pressed }) => [
        styles.row,
        { borderColor: c.line, backgroundColor: pressed ? c.soft : c.surface, paddingRight: Spacing.four + (railed ? RAIL_W : 0) },
      ]}>
      <ItemTile name={item.name} tier={item.tier} symbol={item.symbol} kind={item.kind} size="xs" />
      <Text numberOfLines={1} style={styles.name}>
        {name}
      </Text>
      {item.isNew ? <NewTag /> : null}
      <View style={[styles.badge, { backgroundColor: c.tierText[item.tier] }]} accessibilityElementsHidden>
        <Text style={[styles.badgeText, { color: c.surface }]}>{item.tier}</Text>
      </View>
    </Pressable>
  );
}

/**
 * The letter index down the right edge, like a phone's contacts list: touch
 * or drag over it to jump; a light tick on each new letter. Letters with no
 * items are dimmed and skipped. Screen readers get one adjustable control
 * (swipe up or down for the next or previous letter).
 */
function LetterRail({ available, onPick, bottom }: { available: Set<string>; onPick: (l: string) => void; bottom: number }) {
  const c = useTheme();
  const [height, setHeight] = useState(0);
  const [current, setCurrent] = useState<string | null>(null);
  const last = useRef<string | null>(null);

  const go = (letter: string) => {
    if (letter === last.current) return;
    last.current = letter;
    setCurrent(letter);
    haptic('scrub');
    onPick(letter);
  };
  const at = (e: GestureResponderEvent) => {
    if (!height) return;
    const i = Math.floor((e.nativeEvent.locationY / height) * RAIL_LETTERS.length);
    const letter = RAIL_LETTERS[Math.min(RAIL_LETTERS.length - 1, Math.max(0, i))];
    if (available.has(letter)) go(letter);
  };
  const enabled = RAIL_LETTERS.filter((l) => available.has(l));
  const step = (e: AccessibilityActionEvent) => {
    const from = enabled.indexOf(current ?? '');
    const next = e.nativeEvent.actionName === 'increment' ? from + 1 : from < 0 ? 0 : from - 1;
    const letter = enabled[Math.min(enabled.length - 1, Math.max(0, next))];
    if (letter) go(letter);
  };

  return (
    <View pointerEvents="box-none" style={[styles.railWrap, { bottom }]}>
      <View
        style={styles.rail}
        onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={at}
        onResponderMove={at}
        onResponderRelease={() => {
          last.current = null;
        }}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Letter index"
        accessibilityValue={{ text: current ?? enabled[0] ?? '' }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={step}>
        <View pointerEvents="none" style={styles.railLetters}>
          {RAIL_LETTERS.map((l) => (
            <Text
              key={l}
              style={[styles.railText, { color: available.has(l) ? c.ink : c.muted, opacity: available.has(l) ? 1 : 0.4 }]}>
              {l}
            </Text>
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  head: { padding: Spacing.four, paddingBottom: Spacing.three, gap: Spacing.three },
  pad: { padding: Spacing.five },
  letter: {
    height: HEAD_H,
    justifyContent: 'center',
    paddingHorizontal: Spacing.four,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  letterText: { fontFamily: Fonts.mono, fontSize: 12, lineHeight: 16, letterSpacing: 1, textTransform: 'uppercase' },
  row: {
    height: ROW_H,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingLeft: Spacing.four,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  name: { flex: 1, minWidth: 0, fontSize: 15, lineHeight: 19 },
  badge: { width: 22, height: 22, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontFamily: Fonts.monoMedium, fontSize: 11, lineHeight: 14 },
  railWrap: { position: 'absolute', top: 0, right: 0, bottom: 0, width: RAIL_W + 6, justifyContent: 'center', alignItems: 'flex-end' },
  rail: { width: RAIL_W + 6, paddingVertical: 4 },
  railLetters: { alignItems: 'center', gap: 1 },
  railText: { fontFamily: Fonts.monoMedium, fontSize: 11, lineHeight: 15 },
});
