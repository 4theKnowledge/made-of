/**
 * The Link board (T-0555): the web's bowtie turned on its side to fit a
 * phone. What the current item takes is a row of cards above it, what it
 * leads to a row below it, each row swiping sideways. Up the chain is up
 * the screen. Nothing scrolls vertically, so the goal, the score and the
 * actions never move.
 *
 * Big sides (water goes into 63 things, steel 60):
 * - The goal and the latest hint are pinned to the front of their row, and
 *   the row scrolls back to the front on a new hint, so neither is ever
 *   off-screen.
 * - Past TWO_ROWS_AT a side becomes a two-row sideways grid (eight cards in
 *   view, not four). If both sides are big, the bigger side gets two rows.
 * - "See all N" (in the row's header and as the row's last card) opens a
 *   sheet with every neighbour as a full-width row, grouped by link type.
 *   It's also the easy path for screen readers.
 */
import { BottomSheet, RNHostView } from '@expo/ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';

import { Glow } from '@/components/glow';
import { ItemTile } from '@/components/item-tile';
import { Text } from '@/components/text';
import { Border, Fonts, Spacing, TierFill, TileInk } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import type { ExploreEdge } from '@/lib/api';

import {
  a11yName,
  ActionBar,
  BottomArea,
  type BoardProps,
  groupEdges,
  type LinkGame,
  marksFor,
  RecipeSwitch,
  Squares,
  StatusLine,
  Tag,
  useRecipes,
} from './parts';
import { cap } from './game';

/** A side with more neighbours than this gets a two-row grid. */
const TWO_ROWS_AT = 8;
/** Cards that fit across at 390pt, about: past this a row offers See all. */
const ACROSS = 4;

type Dir = 'up' | 'down';

export function Board(props: BoardProps) {
  return <Inner key={props.g.board!.view.item.code} {...props} />;
}

function Inner({ g, puzzle }: BoardProps) {
  const c = useTheme();
  const dark = useColorScheme() === 'dark';
  const view = g.board!.view;
  const item = view.item;
  const r = useRecipes(view);
  const [sheet, setSheet] = useState<Dir | null>(null);

  const upBig = r.up.length > TWO_ROWS_AT;
  const downBig = r.down.length > TWO_ROWS_AT;
  const upRows = upBig && (!downBig || r.up.length > r.down.length) ? 2 : 1;
  const downRows = downBig && upRows === 1 ? 2 : 1;

  const move = (code: string) => {
    setSheet(null);
    void g.move(code);
  };

  return (
    <View style={{ flex: 1 }}>
      <View style={[styles.goalBar, { borderBottomColor: c.line }]}>
        <ItemTile name={puzzle.goal.name} tier={puzzle.goal.tier} symbol={puzzle.goal.symbol} kind={puzzle.goal.kind} size="sm" />
        <View style={{ flex: 1 }}>
          <Text variant="mono" style={{ fontSize: 10, lineHeight: 13, letterSpacing: 1 }}>
            GOAL
          </Text>
          <Text style={{ fontFamily: Fonts.bold, fontSize: 17 }} numberOfLines={1}>
            {cap(puzzle.goal.name)}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          <Text style={{ fontFamily: Fonts.body, fontSize: 13, color: c.muted }}>
            <Text style={{ fontFamily: Fonts.heavy, fontSize: 22, color: c.ink }}>{g.moves}</Text> / par {puzzle.par}
            {g.hints > 0 ? ` · ${g.hints} ${g.hints === 1 ? 'hint' : 'hints'}` : ''}
          </Text>
          <Squares deltas={g.game.deltas} size={10} />
        </View>
      </View>

      <View style={{ flex: 1, justifyContent: 'space-evenly', gap: Spacing.one, paddingVertical: Spacing.one }}>
        <Band
          title="What it takes"
          arrow="↑"
          dir="up"
          edges={r.up}
          rows={upRows}
          g={g}
          puzzle={puzzle}
          onMove={move}
          onSeeAll={() => setSheet('up')}
          extra={r.recipes.length > 1 ? <RecipeSwitch r={r} /> : null}
        />

        <View
          style={[styles.focus, { backgroundColor: TierFill[item.tier], boxShadow: `3px 3px 0 ${dark ? c.line : TileInk}` }]}
          accessibilityLiveRegion="polite">
          <ItemTile name={item.name} tier={item.tier} symbol={item.symbol} kind={item.kind} size="sm" />
          <View style={{ flex: 1 }}>
            <Text style={styles.focusSub} numberOfLines={1} ellipsizeMode="head">
              {g.game.path.length > 1 ? g.game.path.slice(0, -1).map((p) => cap(p.name)).join(' › ') + ' ›' : 'YOU ARE HERE'}
            </Text>
            <Text style={{ fontFamily: Fonts.heavy, fontSize: 22, lineHeight: 26, color: TileInk }} numberOfLines={1}>
              {cap(item.name)}
            </Text>
          </View>
        </View>

        <Band
          title="What it leads to"
          arrow="↓"
          dir="down"
          edges={r.down}
          rows={downRows}
          g={g}
          puzzle={puzzle}
          onMove={move}
          onSeeAll={() => setSheet('down')}
        />
      </View>

      <BottomArea>
        <StatusLine g={g} puzzle={puzzle} />
        <ActionBar g={g} puzzle={puzzle} />
      </BottomArea>

      <AllSheet
        dir={sheet}
        edges={sheet === 'up' ? r.up : r.down}
        g={g}
        puzzle={puzzle}
        onMove={move}
        onClose={() => setSheet(null)}
        extra={sheet === 'up' && r.recipes.length > 1 ? <RecipeSwitch r={r} /> : null}
      />
    </View>
  );
}

/** The goal first, then the hinted item, then the rest in their groups. */
function arrange(edges: ExploreEdge[], dir: Dir, g: LinkGame, puzzle: BoardProps['puzzle']) {
  const goal = edges.filter((e) => e.item.code === puzzle.goal.code);
  const hint = edges.filter((e) => e.item.code === g.game.lastHintCode && e.item.code !== puzzle.goal.code);
  const pinned = [...goal, ...hint];
  const pinnedCodes = new Set(pinned.map((e) => e.item.code));
  const groups = groupEdges(
    edges.filter((e) => !pinnedCodes.has(e.item.code)),
    dir,
  );
  return { pinned, groups };
}

const columns = <T,>(list: T[], rows: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += rows) out.push(list.slice(i, i + rows));
  return out;
};

function Band({
  title,
  arrow,
  dir,
  edges,
  rows,
  g,
  puzzle,
  onMove,
  onSeeAll,
  extra,
}: {
  title: string;
  arrow: string;
  dir: Dir;
  edges: ExploreEdge[];
  rows: number;
  onMove: (code: string) => void;
  onSeeAll: () => void;
  extra?: ReactNode;
} & BoardProps) {
  const c = useTheme();
  const scroll = useRef<ScrollViewInstance>(null);
  const hintCode = g.game.lastHintCode;
  // A new hint: back to the front of the row, where it's pinned.
  useEffect(() => {
    if (hintCode) scroll.current?.scrollTo({ x: 0, animated: true });
  }, [hintCode]);

  const { pinned, groups } = arrange(edges, dir, g, puzzle);
  // One link type and nothing pinned: its label goes in the header, saving a line.
  const single = groups.length === 1 && pinned.length === 0;
  const overflow = edges.length > ACROSS * rows;
  const card = (e: ExploreEdge) => <Card key={e.linkCode} e={e} g={g} puzzle={puzzle} onMove={onMove} compact={rows > 1} />;
  const grid = (list: ExploreEdge[]) => (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      {columns(list, rows).map((col, i) => (
        <View key={i} style={{ gap: 8 }}>
          {col.map(card)}
        </View>
      ))}
    </View>
  );

  return (
    <View style={{ gap: 4 }}>
      <View style={styles.bandHead}>
        <Text variant="mono" style={styles.bandTitle}>
          {arrow} {single ? groups[0].label : title} · {edges.length}
        </Text>
        {overflow ? (
          <Pressable onPress={onSeeAll} accessibilityRole="button" accessibilityLabel={`See all ${edges.length}: ${title}`} hitSlop={12}>
            <Text style={{ fontFamily: Fonts.bold, fontSize: 13, color: c.accent }}>See all ›</Text>
          </Pressable>
        ) : null}
      </View>
      {extra ? <View style={{ paddingHorizontal: Spacing.four }}>{extra}</View> : null}
      {edges.length === 0 ? (
        <Text variant="muted" style={{ paddingHorizontal: Spacing.four, minHeight: 80 }}>
          {dir === 'up' ? 'Nothing comes before this. As far as physics can tell, it starts here.' : 'Nothing on the map is built from it yet.'}
        </Text>
      ) : (
        <ScrollView ref={scroll} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.band}>
          {pinned.length ? (
            <View style={{ gap: 4 }}>
              <Text variant="mono" style={[styles.glabel, { color: c.ink }]}>
                {pinned.some((e) => e.item.code === puzzle.goal.code) ? 'Goal' : 'Hint'}
              </Text>
              {grid(pinned)}
            </View>
          ) : null}
          {groups.map((gr) => (
            <View key={gr.type} style={{ gap: 4 }}>
              {single ? null : (
                <Text variant="mono" style={styles.glabel}>
                  {gr.label} · {gr.edges.length}
                </Text>
              )}
              {grid(gr.edges)}
            </View>
          ))}
          {overflow ? (
            <View style={{ gap: 4 }}>
              {single ? null : (
                <Text variant="mono" style={styles.glabel}>
                  {' '}
                </Text>
              )}
              <Pressable
                onPress={onSeeAll}
                accessibilityRole="button"
                accessibilityLabel={`See all ${edges.length}`}
                style={({ pressed }) => [
                  styles.card,
                  styles.seeAll,
                  { borderColor: c.ink, backgroundColor: pressed ? c.soft : c.surface, height: rows > 1 ? 76 * 2 + 8 : 80 },
                ]}>
                <Text style={{ fontFamily: Fonts.bold, fontSize: 14, color: c.ink, textAlign: 'center' }}>See all{'\n'}{edges.length}</Text>
              </Pressable>
            </View>
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}

function Card({ e, g, puzzle, onMove, compact }: { e: ExploreEdge; onMove: (code: string) => void; compact: boolean } & BoardProps) {
  const c = useTheme();
  const m = marksFor(g, puzzle, e.item.code);
  const ring = m.goal ? c.good : m.hint ? c.accent : null;
  return (
    <Pressable
      testID={`link-chip-${e.item.code}`}
      onPress={() => onMove(e.item.code)}
      disabled={g.busy || g.game.done}
      accessibilityRole="button"
      accessibilityLabel={a11yName(e.item.name, m)}
      style={({ pressed }) => [
        styles.card,
        compact ? styles.compact : null,
        { borderColor: ring ?? c.line, backgroundColor: pressed ? c.soft : c.surface, opacity: m.closed ? 0.5 : 1 },
      ]}>
      {/* The goal or a hint glows (T-0649); the border keeps its width so nothing shifts. */}
      {ring ? <Glow color={ring} radius={Border.radius} /> : null}
      <ItemTile name={e.item.name} tier={e.item.tier} symbol={e.item.symbol} kind={e.item.kind} size="sm" />
      <Text numberOfLines={compact ? 1 : 2} style={[styles.cardName, m.closed && { textDecorationLine: 'line-through' }]}>
        {cap(e.item.name)}
      </Text>
      {ring ? (
        <View style={{ position: 'absolute', top: -8 }}>
          <Tag m={{ ...m, closed: false }} />
        </View>
      ) : null}
    </Pressable>
  );
}

/** Every neighbour on one side as full-width rows, grouped by link type. */
function AllSheet({
  dir,
  edges,
  g,
  puzzle,
  onMove,
  onClose,
  extra,
}: {
  dir: Dir | null;
  edges: ExploreEdge[];
  onMove: (code: string) => void;
  onClose: () => void;
  extra?: ReactNode;
} & BoardProps) {
  const c = useTheme();
  const { pinned, groups } = arrange(edges, dir ?? 'down', g, puzzle);
  const sections = [...(pinned.length ? [{ type: 'pin', label: 'Goal and hint', edges: pinned }] : []), ...groups];
  return (
    <BottomSheet isPresented={dir !== null} onDismiss={onClose} containerColor={c.surface} snapPoints={['half', 'full']}>
      <RNHostView matchContents={{ vertical: false }}>
        <ScrollView contentContainerStyle={{ gap: Spacing.three, paddingBottom: Spacing.six }} testID="link-all">
          <Text variant="heading">
            {dir === 'up' ? 'What it takes' : 'What it leads to'} · {edges.length}
          </Text>
          {extra}
          {sections.map((s) => (
            <View key={s.type} style={[styles.group, { borderColor: c.line }]}>
              <Text variant="mono" style={[styles.glabel, { paddingHorizontal: 12, paddingTop: 8 }]}>
                {s.label} · {s.edges.length}
              </Text>
              {s.edges.map((e, i) => {
                const m = marksFor(g, puzzle, e.item.code);
                return (
                  <Pressable
                    key={e.linkCode}
                    onPress={() => onMove(e.item.code)}
                    disabled={g.busy || g.game.done}
                    accessibilityRole="button"
                    accessibilityLabel={a11yName(e.item.name, m)}
                    style={({ pressed }) => [
                      styles.row,
                      i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
                      { backgroundColor: pressed ? c.soft : 'transparent', opacity: m.closed ? 0.5 : 1 },
                    ]}>
                    <ItemTile name={e.item.name} tier={e.item.tier} symbol={e.item.symbol} kind={e.item.kind} size="sm" />
                    <Text style={[styles.rowName, m.closed && { textDecorationLine: 'line-through' }]} numberOfLines={2}>
                      {cap(e.item.name)}
                    </Text>
                    <Tag m={m} />
                  </Pressable>
                );
              })}
            </View>
          ))}
        </ScrollView>
      </RNHostView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  goalBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingHorizontal: Spacing.four,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  bandHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: Spacing.four, minHeight: 20 },
  bandTitle: { fontSize: 11, letterSpacing: 1, textTransform: 'uppercase' },
  band: { paddingHorizontal: Spacing.four, gap: 14, paddingTop: 8 },
  glabel: { fontSize: 10, letterSpacing: 0.8, textTransform: 'uppercase' },
  card: {
    width: 80,
    minHeight: 80,
    borderWidth: 1,
    borderRadius: Border.radius,
    alignItems: 'center',
    gap: 5,
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  compact: { minHeight: 76, height: 76, paddingVertical: 6, gap: 3 },
  seeAll: { justifyContent: 'center', borderStyle: 'dashed' },
  cardName: { fontFamily: Fonts.medium, fontSize: 12, lineHeight: 15, textAlign: 'center' },
  focus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: Spacing.four,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 2,
    borderColor: TileInk,
    borderRadius: Border.radius,
  },
  focusSub: { fontFamily: Fonts.mono, fontSize: 10, letterSpacing: 0.6, color: '#33373C' },
  group: { borderWidth: 1, borderRadius: Border.radius, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 12, paddingVertical: 4 },
  rowName: { flex: 1, fontFamily: Fonts.medium, fontSize: 16, lineHeight: 20 },
});
