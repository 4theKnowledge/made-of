import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View, useWindowDimensions } from 'react-native';

import { Text } from '@/components/text';
import { Fonts, type Palette } from '@/constants/theme';
import { haptic } from '@/lib/haptics';

import type { CatalogItem, CombineView, ReadyRecipe } from './api';
import { cap } from './format';
import { COACH, Sheet } from './sheets';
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

/**
 * D23 (T-0573): the recipes your tiles can make right now, as a dense sheet.
 * The same list as the web's recipe strip (the server's `ready` affordance:
 * every ingredient in hand) and the same rule: an output is named only once
 * it's been made this run, otherwise "?". On top, what's new to find now
 * (A + B → ?), as a compact grid; recipes whose result is already made
 * are left out (T-0597: the by-ingredient index was noise). A search field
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
  const windowW = useWindowDimensions().width;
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
  // Only what's new to find: recipes whose result isn't made yet (T-0597).
  const fresh = useMemo(() => rows.filter((r) => !r.out), [rows]);
  const long = fresh.length > SEARCH_FROM;
  const needle = long ? q.trim().toLowerCase() : '';
  const shown = useMemo(() => (needle ? fresh.filter((r) => r.hay.includes(needle)) : fresh), [fresh, needle]);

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

  const chip = (r: Row, width: number) => {
    const partners = r.parts;
    const size = partners.length > 2 ? 22 : T;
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
    <Sheet open={open} onClose={onClose} colors={c} label="New recipes to find" coach={COACH.recipes} dense snapPoints={long ? ['half', 'full'] : undefined}>
      <Text variant="kicker">{`New to find · ${fresh.length}`}</Text>
      {long ? (
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Find by tile…"
          placeholderTextColor={c.muted}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          clearButtonMode="while-editing"
          accessibilityLabel="Find a recipe"
          style={[styles.search, { borderColor: c.ink, color: c.ink, backgroundColor: c.surface }]}
        />
      ) : null}
      {fresh.length === 0 ? (
        <Text style={[styles.empty, { color: c.muted }]}>Nothing new to find with the tiles you have right now. New tiles bring new recipes.</Text>
      ) : (
        <ScrollView
          onLayout={(e) => {
            // A layout pass while the native sheet opens can report a width
            // wider than the screen: never size chips from that (T-0662).
            const m = Math.floor(e.nativeEvent.layout.width);
            if (m > 0 && m <= windowW) setW(m);
          }}
          scrollEnabled={long}
          style={long ? styles.fill : undefined}
          keyboardShouldPersistTaps="handled">
          {shown.length === 0 ? (
            <Text style={[styles.empty, { color: c.muted }]}>No new recipe uses “{q.trim()}”.</Text>
          ) : (
            <View style={styles.grid}>{chipW(2) > 0 ? shown.map((r) => chip(r, chipW(2))) : null}</View>
          )}
        </ScrollView>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  search: { height: 36, borderWidth: 1.5, borderRadius: 6, paddingHorizontal: 10, fontFamily: Fonts.body, fontSize: 14 },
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
