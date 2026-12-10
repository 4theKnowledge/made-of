import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ItemTile } from '@/components/item-tile';
import { Text } from '@/components/text';
import { Border, Fonts, Spacing, TierFill, TierName, TileInk } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { LinkLabel, type ExploreEdge, type LinkType } from '@/lib/api';

import type { ExploreView } from './api';

/** The web's up-side group order (src/lib/rel.ts RORDER). */
const ORDER: LinkType[] = ['e', 'f', 'w', 'n', 's'];
const TIER_ORDER = ['F', 'N', 'M', 'C', 'P', 'S'];
/** Groups fold past this many on a phone, like the web (LIMIT 5, +2 grace). */
const LIMIT = 5;

interface Markers {
  goalCode: string;
  closed: Set<string>;
  hintCode: string | null;
}

/**
 * The daily's board: the web Bowtie at phone width. What the current item
 * takes on the left, the item in the middle, what it leads to on the
 * right, each side grouped by link type. Every chip is a move; closed hubs
 * are tappable too, so the server can say why they're closed.
 *
 * Key it by the item's code so the recipe switch resets on each move.
 */
export function Bowtie({
  view,
  markers,
  disabled,
  onMove,
}: {
  view: ExploreView;
  markers: Markers;
  disabled: boolean;
  onMove: (code: string) => void;
}) {
  const c = useTheme();
  const recipes = [...view.recipes].sort((a, b) => a.position - b.position);
  const [recipeId, setRecipeId] = useState<string | null>(recipes[0]?.id ?? null);
  const up = recipes.length <= 1 ? view.up : view.up.filter((e) => e.recipeId === recipeId || e.recipeId === null);
  const item = view.item;

  return (
    <View style={{ gap: Spacing.two }}>
      <View style={styles.head}>
        <Text variant="mono" style={styles.headText}>
          ← What it takes
        </Text>
        <Text variant="mono" style={[styles.headText, { textAlign: 'right' }]}>
          What it leads to →
        </Text>
      </View>

      <View style={styles.stage}>
        <View style={styles.col}>
          {recipes.length > 1 ? (
            <View style={{ gap: 4 }}>
              <Text variant="mono" style={styles.glabel}>
                {recipes.length} ways to make it
              </Text>
              <View accessibilityRole="tablist" style={[styles.seg, { borderColor: c.ink }]}>
                {recipes.map((r, i) => {
                  const on = r.id === recipeId;
                  return (
                    <Pressable
                      key={r.id}
                      onPress={() => setRecipeId(r.id)}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: on }}
                      style={[styles.segBtn, i > 0 && { borderTopWidth: Border.width, borderColor: c.ink }, { backgroundColor: on ? c.ink : c.surface }]}>
                      <Text numberOfLines={2} style={{ fontFamily: Fonts.medium, fontSize: 11, textAlign: 'center', color: on ? c.bg : c.ink }}>
                        {r.label ?? `Way ${i + 1}`}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}
          <Side edges={up} dir="up" markers={markers} disabled={disabled} onMove={onMove} />
        </View>

        <View
          accessibilityLiveRegion="polite"
          style={[styles.focus, { backgroundColor: TierFill[item.tier] }]}>
          <View style={styles.stats}>
            <View style={styles.stat}>
              <Text style={styles.statN}>{view.stepsFromBigBang ?? '—'}</Text>
              <Text style={styles.statL}>{view.stepsFromBigBang === 0 ? 'this is the start' : 'steps from the big bang'}</Text>
            </View>
            <View style={styles.stat}>
              <Text style={styles.statN}>{view.ancestorCount}</Text>
              <Text style={styles.statL}>things can go into it</Text>
            </View>
          </View>
          <ItemTile name={item.name} tier={item.tier} symbol={item.symbol} kind={item.kind} size="md" />
          <Text accessibilityRole="header" style={styles.focusName}>
            {item.name}
          </Text>
          <Text style={styles.pills}>
            {TierName[item.tier]} · {item.kind}
          </Text>
        </View>

        <View style={styles.col}>
          <Side edges={view.down} dir="down" markers={markers} disabled={disabled} onMove={onMove} />
        </View>
      </View>

      {/* On phones the fact sits under the bowtie, as on the web. */}
      {item.fact ? <Text variant="muted">{item.fact}</Text> : null}
    </View>
  );
}

function Side({
  edges,
  dir,
  markers,
  disabled,
  onMove,
}: {
  edges: ExploreEdge[];
  dir: 'up' | 'down';
  markers: Markers;
  disabled: boolean;
  onMove: (code: string) => void;
}) {
  if (edges.length === 0) {
    return (
      <Text variant="muted" style={styles.empty}>
        {dir === 'up'
          ? 'Nothing comes before this. As far as physics can tell, this is where it starts.'
          : 'Nothing on this map is built from it yet.'}
      </Text>
    );
  }
  return (
    <>
      {ORDER.map((t) => {
        const group = edges
          .filter((e) => e.type === t)
          .sort((a, b) => TIER_ORDER.indexOf(a.item.tier) - TIER_ORDER.indexOf(b.item.tier) || a.item.name.localeCompare(b.item.name));
        if (group.length === 0) return null;
        return <Group key={t} type={t} dir={dir} edges={group} markers={markers} disabled={disabled} onMove={onMove} />;
      })}
    </>
  );
}

function Group({
  type,
  dir,
  edges,
  markers,
  disabled,
  onMove,
}: {
  type: LinkType;
  dir: 'up' | 'down';
  edges: ExploreEdge[];
  markers: Markers;
  disabled: boolean;
  onMove: (code: string) => void;
}) {
  const c = useTheme();
  const [expanded, setExpanded] = useState(false);
  const fold = !expanded && edges.length > LIMIT + 2;
  const shown = fold ? edges.slice(0, LIMIT) : edges;
  return (
    <View style={{ gap: 4 }}>
      <Text variant="mono" style={[styles.glabel, { textAlign: dir === 'up' ? 'right' : 'left' }]}>
        {LinkLabel[type][dir]}
      </Text>
      {shown.map((e) => (
        <Chip key={e.linkCode} edge={e} markers={markers} disabled={disabled} onMove={onMove} />
      ))}
      {fold ? (
        <Pressable onPress={() => setExpanded(true)} accessibilityRole="button" style={styles.more}>
          <Text style={{ fontFamily: Fonts.medium, fontSize: 12, color: c.accent }}>+ {edges.length - shown.length} more</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function Chip({
  edge,
  markers,
  disabled,
  onMove,
}: {
  edge: ExploreEdge;
  markers: Markers;
  disabled: boolean;
  onMove: (code: string) => void;
}) {
  const c = useTheme();
  const it = edge.item;
  const closed = markers.closed.has(it.code);
  const goal = markers.goalCode === it.code;
  const hint = markers.hintCode === it.code;
  const ring = goal ? c.good : hint ? c.accent : null;
  const label = `${it.name}${goal ? ', the goal' : ''}${closed ? ', closed in puzzles' : ''}${hint ? ', hinted' : ''}`;
  return (
    <Pressable
      // Closed chips still fire, so the server can say why (the web's shake).
      onPress={() => onMove(it.code)}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={`link-chip-${it.code}`}
      style={({ pressed }) => [
        styles.chip,
        {
          borderColor: ring ?? c.line,
          backgroundColor: pressed ? c.soft : c.surface,
          opacity: closed ? 0.5 : 1,
          transform: [{ scale: pressed ? 0.96 : 1 }],
        },
        ring && { borderWidth: 2, boxShadow: `0 0 0 3px ${ring}55` },
      ]}>
      <ItemTile name={it.name} tier={it.tier} symbol={it.symbol} kind={it.kind} size="sm" />
      <Text
        numberOfLines={2}
        style={[
          styles.chipName,
          closed && { textDecorationLine: 'line-through', textDecorationColor: c.muted },
        ]}>
        {it.name}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', justifyContent: 'space-between' },
  headText: { fontSize: 10, letterSpacing: 0.6, textTransform: 'uppercase' },
  stage: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  col: { flex: 1, gap: 10, minWidth: 0 },
  glabel: { fontSize: 9, lineHeight: 12, letterSpacing: 0.5, textTransform: 'uppercase' },
  seg: { borderWidth: Border.width, borderRadius: Border.radius, overflow: 'hidden' },
  segBtn: { minHeight: 36, paddingHorizontal: 6, paddingVertical: 4, justifyContent: 'center' },
  empty: { fontSize: 11, lineHeight: 15 },
  chip: {
    borderWidth: Border.width,
    borderRadius: Border.radius,
    paddingHorizontal: 3,
    paddingVertical: 5,
    alignItems: 'center',
    gap: 3,
    minHeight: 44,
  },
  chipName: { fontSize: 11, lineHeight: 13, textAlign: 'center', fontFamily: Fonts.medium },
  more: { minHeight: 32, alignItems: 'center', justifyContent: 'center' },
  focus: {
    flex: 1.32,
    minWidth: 0,
    borderWidth: 2,
    borderColor: TileInk,
    borderRadius: 4,
    padding: 9,
    gap: 8,
    alignItems: 'center',
    boxShadow: `3px 3px 0 ${TileInk}`,
  },
  stats: { flexDirection: 'row', gap: 4, alignSelf: 'stretch' },
  stat: { flex: 1 },
  statN: { fontFamily: Fonts.bold, fontSize: 17, color: TileInk },
  statL: { fontFamily: Fonts.mono, fontSize: 8.5, lineHeight: 10, color: '#33373C' },
  focusName: { fontFamily: Fonts.heavy, fontSize: 17, lineHeight: 20, textAlign: 'center', color: TileInk },
  pills: { fontFamily: Fonts.mono, fontSize: 9.5, textAlign: 'center', color: '#33373C', textTransform: 'uppercase' },
});
