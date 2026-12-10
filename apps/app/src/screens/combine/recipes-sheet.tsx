import { useMemo, useState } from 'react';
import { Pressable, SectionList, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';

import { Text } from '@/components/text';
import { Fonts, type Palette } from '@/constants/theme';
import { haptic } from '@/lib/haptics';

import type { CatalogItem, CombineView, ReadyRecipe } from './api';
import { cap } from './format';
import { Sheet } from './sheets';
import { TileFace } from './tile';

/** Past this many, the list gets a search field and the sheet opens at half height. */
const SEARCH_FROM = 12;
const T = 28;
const GAP = 6;

interface Row {
  id: string;
  parts: string[];
  out: CatalogItem | null;
  outId: string | null;
  /** Lower-case names to filter on: the inputs and, once made, the output. */
  hay: string;
}

interface Section {
  key: string;
  /** The input this section indexes (null: the "make now" section). */
  input: CatalogItem | null;
  inputId: string | null;
  count: number;
  /** One item: the section's whole chip grid (virtualised by section). */
  data: { rows: Row[]; under: string | null }[];
}

/**
 * D23 (T-0573): the recipes your tiles can make right now, as a dense sheet.
 * The same list as the web's recipe strip (the server's `ready` affordance:
 * every ingredient in hand) and the same rule: an output is named only once
 * it's been made this run, otherwise "?". On top, what's new to find now
 * (A + B → ?); below, an index by input ("what can I do with this?"), hubs
 * first, each a compact grid of "partner → result" chips. A search field
 * appears once the list is long. Tapping a chip closes the sheet and lights
 * the recipe's tiles on the board.
 */
export function RecipesSheet({
  open,
  onClose,
  view,
  items,
  colors: c,
  ready,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  view: CombineView;
  items: ReadonlyMap<string, CatalogItem>;
  colors: Palette;
  ready: ReadyRecipe[];
  onPick: (id: string) => void;
}) {
  const [q, setQ] = useState('');
  const [w, setW] = useState(0);
  const rows = useMemo<Row[]>(
    () =>
      ready.map((r) => {
        const parts = [...r.board.map((x) => view.board[x]), ...r.tray.map((i) => view.tray[i]), ...r.hold.map((i) => view.hold[i])].filter(
          (x): x is string => !!x,
        );
        const out = r.out ? (items.get(r.out) ?? null) : null;
        const names = parts.map((x) => items.get(x)?.name ?? '');
        if (out) names.push(out.name);
        return { id: r.id, parts, out, outId: out ? r.out : null, hay: names.join(' ').toLowerCase() };
      }),
    [ready, view.board, view.tray, view.hold, items],
  );
  const long = rows.length > SEARCH_FROM;
  const needle = long ? q.trim().toLowerCase() : '';
  const sections = useMemo<Section[]>(() => {
    const hit = needle ? rows.filter((r) => r.hay.includes(needle)) : rows;
    const out: Section[] = [];
    const fresh = hit.filter((r) => !r.out);
    if (fresh.length) out.push({ key: 'new', input: null, inputId: null, count: fresh.length, data: [{ rows: fresh, under: null }] });
    const by = new Map<string, Row[]>();
    for (const r of hit) for (const x of new Set(r.parts)) by.set(x, [...(by.get(x) ?? []), r]);
    const inputs = [...by.keys()].filter((x) => items.has(x));
    inputs.sort((a, b) => by.get(b)!.length - by.get(a)!.length || items.get(a)!.name.localeCompare(items.get(b)!.name));
    for (const x of inputs) {
      const rs = by.get(x)!.slice().sort((a, b) => Number(!!a.out) - Number(!!b.out) || (a.out?.name ?? '').localeCompare(b.out?.name ?? ''));
      out.push({ key: `in:${x}`, input: items.get(x)!, inputId: x, count: rs.length, data: [{ rows: rs, under: x }] });
    }
    return out;
  }, [rows, needle, items]);

  // Four chips a row from 390pt screens, three below.
  const cols = useWindowDimensions().width >= 390 ? 4 : 3;
  const chipW = (n: number) => (w > 0 ? Math.floor((w - (n - 1) * GAP) / n) : 0);

  const tile = (id: string, size: number, key: string) => {
    const it = items.get(id);
    return it ? <TileFace key={key} item={it} size={size} label={false} /> : null;
  };
  const unknown = (size: number) => (
    <View accessibilityLabel="Unknown item" style={[styles.unk, { width: size, height: size, borderColor: c.accent, backgroundColor: `${c.accent}1F` }]}>
      <Text style={[styles.unkQ, { color: c.accent, fontSize: size * 0.55, lineHeight: size * 0.8 }]}>?</Text>
    </View>
  );

  const chip = (r: Row, under: string | null, width: number) => {
    // Under an input's header the chip shows only the other inputs.
    let skipped = false;
    const partners = r.parts.filter((x) => {
      if (!skipped && x === under) {
        skipped = true;
        return false;
      }
      return true;
    });
    const n = partners.length;
    const size = under == null ? (n > 2 ? 22 : T) : n === 1 ? T : n === 2 ? 20 : 16;
    return (
      <Pressable
        key={r.id}
        onPress={() => {
          haptic('move');
          onPick(r.id);
        }}
        accessibilityRole="button"
        accessibilityLabel={`${r.parts.map((x) => cap(items.get(x)?.name ?? '')).join(' + ')} make ${r.out ? cap(r.out.name) : 'an unknown item'}. Show the tiles`}
        style={({ pressed }) => [styles.chip, { width, borderColor: pressed ? c.ink : c.line, backgroundColor: c.soft }]}>
        <View style={styles.chipRow}>
          {partners.map((x, j) => (
            <View key={`${x}-${j}`} style={styles.part}>
              {j > 0 ? <Text style={[styles.op, { color: c.muted }]}>+</Text> : null}
              {tile(x, size, x)}
            </View>
          ))}
          <Text style={[styles.op, { color: c.muted }]}>→</Text>
          {r.outId ? tile(r.outId, T, 'out') : unknown(T)}
        </View>
        {r.out ? (
          <Text numberOfLines={1} style={[styles.name, { color: c.ink }]}>
            {cap(r.out.name)}
          </Text>
        ) : null}
      </Pressable>
    );
  };

  return (
    <Sheet open={open} onClose={onClose} colors={c} label="Recipes ready now" dense snapPoints={long ? ['half', 'full'] : undefined}>
      <Text variant="kicker">{`Recipes · ${rows.length}`}</Text>
      {long ? (
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Find by tile or result…"
          placeholderTextColor={c.muted}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          clearButtonMode="while-editing"
          accessibilityLabel="Find a recipe"
          style={[styles.search, { borderColor: c.ink, color: c.ink, backgroundColor: c.surface }]}
        />
      ) : null}
      {rows.length === 0 ? (
        <Text style={[styles.empty, { color: c.muted }]}>Nothing combines with the tiles you have right now. New tiles bring new recipes.</Text>
      ) : (
        <View onLayout={(e) => setW(Math.floor(e.nativeEvent.layout.width))} style={long ? styles.fill : undefined}>
          <SectionList
            sections={sections}
            keyExtractor={(_, i) => String(i)}
            renderItem={({ item }) => {
              const n = item.under == null ? 2 : cols;
              const cw = chipW(n);
              return <View style={styles.grid}>{cw > 0 ? item.rows.map((r) => chip(r, item.under, cw)) : null}</View>;
            }}
            renderSectionHeader={({ section }) => (
              <View style={[styles.head, { backgroundColor: c.surface }]} accessibilityRole="header">
                {section.inputId ? tile(section.inputId, 24, 'h') : null}
                <Text numberOfLines={1} style={[styles.headName, { color: c.ink }]}>
                  {section.input ? cap(section.input.name) : 'New to find now'}
                </Text>
                <Text style={[styles.headCount, { color: c.muted }]}>{section.input ? `· goes into ${section.count}` : `· ${section.count}`}</Text>
              </View>
            )}
            SectionSeparatorComponent={() => <View style={styles.sep} />}
            stickySectionHeadersEnabled
            scrollEnabled={long}
            style={long ? styles.fill : undefined}
            keyboardShouldPersistTaps="handled"
            initialNumToRender={8}
            windowSize={7}
            ListEmptyComponent={<Text style={[styles.empty, { color: c.muted }]}>No recipe uses “{q.trim()}”.</Text>}
          />
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  search: { height: 36, borderWidth: 1.5, borderRadius: 6, paddingHorizontal: 10, fontFamily: Fonts.body, fontSize: 14 },
  head: { height: 32, flexDirection: 'row', alignItems: 'center', gap: 6 },
  headName: { flexShrink: 1, fontFamily: Fonts.bold, fontSize: 13 },
  headCount: { marginLeft: 'auto', fontFamily: Fonts.mono, fontSize: 11 },
  sep: { height: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  chip: { paddingHorizontal: 5, paddingVertical: 4, borderWidth: 1, borderRadius: 6, alignItems: 'center', gap: 2 },
  chipRow: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  part: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  op: { fontFamily: Fonts.monoMedium, fontSize: 11 },
  name: { alignSelf: 'stretch', textAlign: 'center', fontFamily: Fonts.bold, fontSize: 10, lineHeight: 12 },
  unk: { borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  unkQ: { fontFamily: Fonts.monoMedium },
  empty: { fontSize: 14, lineHeight: 20, textAlign: 'center', paddingVertical: 8 },
});
