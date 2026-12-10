import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Card } from '@/components/card';
import { ItemTile } from '@/components/item-tile';
import { Text } from '@/components/text';
import { Border, Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { ExploreEdge, ExploreView, LinkType } from '@/lib/api';
import { CONFIDENCE, REL, RORDER } from '@/lib/taxonomy';
import { useConfidenceColour } from '@/screens/item/evidence-sheet';

type Side = 'up' | 'down';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const TIER_ORDER = ['F', 'N', 'M', 'C', 'P', 'S'];
/** A group folds past this many rows (and only when it hides more than two), as the old list and the web's phone groups did. */
const FOLD_LIMIT = 5;

/**
 * The bowtie's links written out, below it: what it takes and what it
 * leads to, a group per link type in the web's order (the item page's
 * /i/[slug] panels: group name and its one-line description), and when
 * there are several recipes, a section per recipe with the links that
 * hold whatever the recipe after them. Each row is a link: the item, the
 * relation, whether it has sources and its confidence. Tap a row to open
 * the item; tap its confidence pill for the evidence sheet. Uses only the
 * one-item view the bowtie already has.
 */
export function LinkList({
  v,
  onOpen,
  onEvidence,
}: {
  v: ExploreView;
  onOpen: (edge: ExploreEdge) => void;
  onEvidence: (edge: ExploreEdge, dir: Side) => void;
}) {
  const recipes = [...v.recipes].sort((a, b) => a.position - b.position);
  const several = recipes.length > 1;
  const shared = v.up.filter((e) => e.recipeId == null);
  const row = { onOpen, onEvidence };

  return (
    <>
      <Card testID="link-list-up">
        <Text variant="kicker" accessibilityRole="header">
          ← What it takes
        </Text>
        {v.up.length === 0 ? (
          <Text variant="muted">Nothing comes before this. As far as physics can tell, this is where it starts.</Text>
        ) : several ? (
          <>
            <Text variant="mono" style={styles.small}>
              {recipes.length} ways to make it
            </Text>
            {recipes.map((r, i) => {
              const edges = v.up.filter((e) => e.recipeId === r.id);
              if (edges.length === 0) return null;
              return (
                <Section key={r.id} title={cap(r.label ?? `Way ${i + 1}`)}>
                  <Groups edges={edges} dir="up" {...row} />
                </Section>
              );
            })}
            {shared.length > 0 && (
              <Section title="Whichever way">
                <Groups edges={shared} dir="up" {...row} />
              </Section>
            )}
          </>
        ) : (
          <Groups edges={v.up} dir="up" {...row} />
        )}
      </Card>

      <Card testID="link-list-down">
        <Text variant="kicker" accessibilityRole="header">
          What it leads to →
        </Text>
        {v.down.length === 0 ? (
          <Text variant="muted">Nothing on this map is built from it yet.</Text>
        ) : (
          <Groups edges={v.down} dir="down" {...row} />
        )}
      </Card>
    </>
  );
}

/** A recipe's block on the up side: its name, ruled off, then its groups. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  const c = useTheme();
  return (
    <View style={[styles.section, { borderTopColor: c.line }]}>
      <Text style={styles.sectionTitle} accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

interface RowHandlers {
  onOpen: (edge: ExploreEdge) => void;
  onEvidence: (edge: ExploreEdge, dir: Side) => void;
}

/** One side's links grouped by type in RORDER, tier then name inside each (the bowtie's order). */
function Groups({ edges, dir, ...row }: { edges: ExploreEdge[]; dir: Side } & RowHandlers) {
  const groups = RORDER.map((t) => ({
    type: t,
    edges: edges
      .filter((e) => e.type === t)
      .sort((a, b) => TIER_ORDER.indexOf(a.item.tier) - TIER_ORDER.indexOf(b.item.tier) || a.item.name.localeCompare(b.item.name)),
  })).filter((g) => g.edges.length > 0);
  return (
    <>
      {groups.map((g) => (
        <Group key={g.type} type={g.type} edges={g.edges} dir={dir} {...row} />
      ))}
    </>
  );
}

function Group({ type, edges, dir, onOpen, onEvidence }: { type: LinkType; edges: ExploreEdge[]; dir: Side } & RowHandlers) {
  const c = useTheme();
  const [open, setOpen] = useState(false);
  const fold = !open && edges.length > FOLD_LIMIT + 2;
  const shown = fold ? edges.slice(0, FOLD_LIMIT) : edges;
  return (
    <View style={styles.group}>
      <View style={styles.glabel}>
        <Text style={styles.gname} accessibilityRole="header">
          {dir === 'up' ? REL[type].group : REL[type].down}
        </Text>
        <RelLine type={type} />
        <Text variant="mono" style={styles.small}>
          {edges.length}
        </Text>
      </View>
      {dir === 'up' && REL[type].desc ? (
        <Text variant="muted" style={styles.desc}>
          {REL[type].desc}
        </Text>
      ) : null}
      {shown.map((e) => (
        <LinkRow key={e.linkCode} edge={e} dir={dir} onOpen={() => onOpen(e)} onEvidence={() => onEvidence(e, dir)} />
      ))}
      {fold && (
        <Pressable onPress={() => setOpen(true)} accessibilityRole="button" style={styles.more} hitSlop={4}>
          <Text variant="link" style={{ color: c.accent }}>
            + {edges.length - shown.length} more
          </Text>
        </Pressable>
      )}
    </View>
  );
}

/** The dash pattern that marks a link type on the bowtie's wires. */
function RelLine({ type }: { type: LinkType }) {
  const c = useTheme();
  return (
    <Svg width={26} height={8} aria-hidden>
      <Path d="M1 4h24" stroke={c.muted} strokeWidth={1.6} strokeLinecap="round" strokeDasharray={REL[type].dash || undefined} />
    </Svg>
  );
}

/**
 * One link, laid out like a Directory row: tile and name (tap to open the
 * item, the app's convention), the relation and whether sources are
 * attached under the name, and a trailing confidence pill that opens the
 * evidence sheet.
 */
function LinkRow({ edge, dir, onOpen, onEvidence }: { edge: ExploreEdge; dir: Side; onOpen: () => void; onEvidence: () => void }) {
  const c = useTheme();
  const colour = useConfidenceColour();
  const it = edge.item;
  const conf = CONFIDENCE[edge.confidence];
  const rel = REL[edge.type][dir].toLowerCase();
  const name = cap(it.name);
  return (
    <View style={[styles.row, { borderTopColor: c.line }]}>
      <Pressable
        onPress={onOpen}
        accessibilityRole="link"
        accessibilityLabel={`${name}, ${rel}`}
        style={({ pressed }) => [styles.rowMain, pressed && { backgroundColor: c.soft }]}>
        <ItemTile name={it.name} tier={it.tier} symbol={it.symbol} kind={it.kind} size="xs" flat />
        <View style={styles.rowText}>
          <Text style={styles.name} numberOfLines={1}>
            {name}
          </Text>
          <Text variant="mono" style={styles.small} numberOfLines={2}>
            {rel}
            <Text variant="mono" style={[styles.small, { color: edge.hasEvidence ? c.accent : c.muted }]}>
              {edge.hasEvidence ? ' · sources' : ' · no sources yet'}
            </Text>
          </Text>
        </View>
      </Pressable>
      <Pressable
        onPress={onEvidence}
        accessibilityRole="button"
        accessibilityLabel={`Evidence for ${rel} ${it.name}: ${conf.label}${edge.hasEvidence ? ', with sources' : ''}`}
        testID="evidence-pill"
        hitSlop={7}
        style={({ pressed }) => [styles.pill, { borderColor: c.line, backgroundColor: pressed ? c.soft : 'transparent' }]}>
        <View style={[styles.dot, { backgroundColor: colour(edge.confidence) }]} />
        <Text variant="mono" style={[styles.small, { color: c.ink }]}>
          {conf.label.toLowerCase()}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  small: { fontSize: 11, lineHeight: 15 },
  section: { marginTop: Spacing.two, paddingTop: Spacing.two, borderTopWidth: Border.width },
  sectionTitle: { fontFamily: Fonts.heavy, fontSize: 16, lineHeight: 20 },
  group: { marginTop: Spacing.two },
  glabel: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  gname: { fontFamily: Fonts.bold, fontSize: 14, lineHeight: 18 },
  desc: { fontSize: 12.5, lineHeight: 17, marginBottom: 2 },
  // Directory rows (explore-screen.tsx): 56pt, 36pt tile, 12pt gap, 15/19 name.
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, borderTopWidth: StyleSheet.hairlineWidth },
  rowMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 4, marginHorizontal: -4, borderRadius: 3 },
  rowText: { flex: 1, minWidth: 0, gap: 1 },
  name: { fontSize: 15, lineHeight: 19 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 30, paddingHorizontal: 9, borderRadius: 15, borderWidth: 1 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  more: { paddingVertical: 8, alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
});
