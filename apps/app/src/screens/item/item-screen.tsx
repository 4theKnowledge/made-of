import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, Share, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Card } from '@/components/card';
import { FeedbackSheet, type FeedbackPrefill } from '@/components/feedback-sheet';
import { ItemTile } from '@/components/item-tile';
import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { refreshBanner, SiteBanner } from '@/components/site-banner';
import { Text } from '@/components/text';
import { Border, Fonts, Spacing, TierFill, TierName, TileInk } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, ApiError, type ExploreEdge, type ExploreItem, type ExploreView, type LinkType } from '@/lib/api';
import { siteUrl } from '@/lib/site';
import { formatFirstAppeared, kindLabel, REL, RORDER } from '@/lib/taxonomy';
import { useFetch } from '@/lib/use-fetch';
import { EvidenceSheet, useConfidenceColour, type EvidenceTarget } from '@/screens/item/evidence-sheet';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const TIER_ORDER = ['F', 'N', 'M', 'C', 'P', 'S'];
/** The web folds a group past this many chips on a phone (and only when it hides more than two). */
const FOLD_LIMIT = 5;

const openItem = (code: string) => router.push({ pathname: '/item/[code]', params: { code } });

/**
 * One item's neighbourhood: the web's Explore page (/explore/[slug]) for a
 * phone, with the item page's (/i/[slug]) "Report a mistake". The focus card
 * first (it's the page's subject), then what it takes (with the recipe
 * switch), then what it leads to, the report link, and the chain from the
 * big bang. Evidence dots open the link's sources.
 */
export function ItemScreen() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const view = useFetch(() => api.view(code), [code]);
  const v = view.data;
  const [report, setReport] = useState<FeedbackPrefill | null>(null);
  const [evidence, setEvidence] = useState<EvidenceTarget | null>(null);

  return (
    <Screen
      onRefresh={() => {
        view.retry();
        void refreshBanner();
      }}
      refreshing={view.refreshing}>
      <Stack.Screen
        options={{
          title: v ? cap(v.item.name) : '',
          headerRight: v ? () => <ShareButton item={v.item} /> : undefined,
        }}
      />
      <SiteBanner />
      {!v ? (
        view.error instanceof ApiError && view.error.status === 404 ? (
          <View style={{ gap: 6 }}>
            <Text variant="heading">Not found</Text>
            <Text variant="muted">This item isn’t on the map, or it isn’t live yet.</Text>
          </View>
        ) : (
          <LoadState {...view} />
        )
      ) : (
        <Body
          key={v.item.code}
          v={v}
          onEvidence={setEvidence}
          onReport={() =>
            setReport({ type: 'report', payload: { category: 'item_wrong', itemId: v.item.slug, recipeInputs: [v.item.name] } })
          }
        />
      )}
      <FeedbackSheet
        open={report !== null}
        initial={report ?? undefined}
        onDismiss={() => setReport(null)}
        url={v ? siteUrl(`/explore/${v.item.slug}`) : undefined}
      />
      <EvidenceSheet target={evidence} onClose={() => setEvidence(null)} />
    </Screen>
  );
}

function Body({ v, onEvidence, onReport }: { v: ExploreView; onEvidence: (t: EvidenceTarget) => void; onReport: () => void }) {
  const c = useTheme();
  // Recipe-scoped links belong to one recipe; item-level ones (recipeId
  // null) always show. The first recipe is picked to start, as on the web.
  const recipes = [...v.recipes].sort((a, b) => a.position - b.position);
  const [picked, setPicked] = useState<string | null>(null);
  const recipeId = picked ?? recipes[0]?.id ?? null;
  const up = recipes.length <= 1 ? v.up : v.up.filter((e) => e.recipeId == null || e.recipeId === recipeId);
  const evidenceFor = (e: ExploreEdge, dir: 'up' | 'down') =>
    onEvidence({
      linkCode: e.linkCode,
      type: e.type,
      confidence: e.confidence,
      direction: dir,
      fromName: dir === 'up' ? e.item.name : v.item.name,
      toName: dir === 'up' ? v.item.name : e.item.name,
    });

  return (
    <>
      <Focus v={v} />

      <Card>
        <Text variant="kicker" accessibilityRole="header">
          ← What it takes
        </Text>
        {recipes.length > 1 && (
          <View style={{ gap: 6, marginTop: 4 }}>
            <Text variant="mono" style={styles.small}>
              {recipes.length} ways to make it
            </Text>
            <View style={styles.recipes} accessibilityRole="tablist" accessibilityLabel="Recipe">
              {recipes.map((r, i) => {
                const on = r.id === recipeId;
                return (
                  <Pressable
                    key={r.id}
                    onPress={() => setPicked(r.id)}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: on }}
                    style={({ pressed }) => [
                      styles.recipe,
                      { borderColor: c.ink, backgroundColor: on ? c.selected : pressed ? c.soft : c.surface },
                    ]}>
                    <Text style={{ fontFamily: Fonts.medium, fontSize: 14, color: on ? c.onSelected : c.ink }}>{r.label ?? `Way ${i + 1}`}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}
        <Side edges={up} dir="up" onEvidence={evidenceFor} empty="Nothing comes before this. As far as physics can tell, this is where it starts." />
      </Card>

      <Card>
        <Text variant="kicker" accessibilityRole="header">
          What it leads to →
        </Text>
        <Side edges={v.down} dir="down" onEvidence={evidenceFor} empty="Nothing on this map is built from it yet." />
      </Card>

      <Pressable
        onPress={onReport}
        accessibilityRole="button"
        style={({ pressed }) => [styles.reportBtn, { borderColor: c.ink, backgroundColor: pressed ? c.soft : c.surface }]}>
        <Text style={{ fontFamily: Fonts.bold, fontSize: 14 }}>Something off about {v.item.name}? Report it.</Text>
      </Pressable>

      {v.originChain.length > 1 && <Origin item={v.item} chain={v.originChain} />}
    </>
  );
}

/** The focus card: stats, the tile, name, tier and kind, the fact and when it first appeared. */
function Focus({ v }: { v: ExploreView }) {
  const it = v.item;
  const yr = formatFirstAppeared(it.firstAppeared);
  return (
    <View style={[styles.focus, { backgroundColor: TierFill[it.tier] }]} accessibilityLabel={undefined}>
      <View style={styles.stats}>
        <Stat value={v.stepsFromBigBang ?? '—'} label={v.stepsFromBigBang === 0 ? 'this is the start' : 'steps from the big bang'} />
        <Stat value={v.ancestorCount} label="things can go into it" right />
      </View>
      <View style={styles.fhead}>
        <View>
          <ItemTile name={it.name} tier={it.tier} symbol={it.symbol} kind={it.kind} size="lg" />
          {it.kind !== 'element' && it.symbol ? <Text style={styles.fsym}>{it.symbol}</Text> : null}
        </View>
        <Text style={styles.fname} accessibilityRole="header">
          {it.name}
        </Text>
        <View style={styles.pills}>
          <Text style={[styles.pill, styles.pillTier]}>{TierName[it.tier]}</Text>
          <Text style={styles.pill}>{kindLabel(it.kind)}</Text>
        </View>
      </View>
      {it.fact ? <Text style={styles.fact}>{it.fact}</Text> : null}
      <View style={styles.when}>
        <Text style={styles.whenLabel}>First appeared</Text>
        <Text style={[styles.whenValue, !yr && { fontFamily: Fonts.body, opacity: 0.7 }]}>{yr ? yr.label : 'Date not yet known'}</Text>
      </View>
    </View>
  );
}

function Stat({ value, label, right }: { value: number | string; label: string; right?: boolean }) {
  return (
    <View style={[{ maxWidth: '48%' }, right && { alignItems: 'flex-end' }]}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={[styles.statLabel, right && { textAlign: 'right' }]}>{label}</Text>
    </View>
  );
}

/** One side of the bowtie: groups by link type in the web's order, tier then name inside each. */
function Side({
  edges,
  dir,
  empty,
  onEvidence,
}: {
  edges: ExploreEdge[];
  dir: 'up' | 'down';
  empty: string;
  onEvidence: (e: ExploreEdge, dir: 'up' | 'down') => void;
}) {
  const groups = RORDER.map((t) => ({
    type: t,
    edges: edges
      .filter((e) => e.type === t)
      .sort((a, b) => TIER_ORDER.indexOf(a.item.tier) - TIER_ORDER.indexOf(b.item.tier) || a.item.name.localeCompare(b.item.name)),
  })).filter((g) => g.edges.length > 0);
  if (groups.length === 0) return <Text variant="muted">{empty}</Text>;
  return (
    <>
      {groups.map((g) => (
        <Group key={g.type} type={g.type} edges={g.edges} dir={dir} onEvidence={onEvidence} />
      ))}
    </>
  );
}

function Group({
  type,
  edges,
  dir,
  onEvidence,
}: {
  type: LinkType;
  edges: ExploreEdge[];
  dir: 'up' | 'down';
  onEvidence: (e: ExploreEdge, dir: 'up' | 'down') => void;
}) {
  const c = useTheme();
  const [open, setOpen] = useState(false);
  const fold = !open && edges.length > FOLD_LIMIT + 2;
  const shown = fold ? edges.slice(0, FOLD_LIMIT) : edges;
  return (
    <View style={{ marginTop: 8 }}>
      <View style={styles.glabel}>
        <Text variant="mono">{REL[type][dir]}</Text>
        <RelLine type={type} />
        <Text variant="mono" style={styles.small}>
          {edges.length}
        </Text>
      </View>
      {shown.map((e) => (
        <EdgeRow key={e.linkCode} edge={e} onEvidence={() => onEvidence(e, dir)} />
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

/** The dash pattern that marks a link type on the web's wires and group labels. */
function RelLine({ type }: { type: LinkType }) {
  const c = useTheme();
  return (
    <Svg width={26} height={8} aria-hidden>
      <Path d="M1 4h24" stroke={c.muted} strokeWidth={1.6} strokeLinecap="round" strokeDasharray={REL[type].dash || undefined} />
    </Svg>
  );
}

/** A linked item: tap to open it; its evidence dot (when it has evidence) opens the sources. */
function EdgeRow({ edge, onEvidence }: { edge: ExploreEdge; onEvidence: () => void }) {
  const c = useTheme();
  const colour = useConfidenceColour();
  const it = edge.item;
  return (
    <View style={styles.edge}>
      <Pressable
        onPress={() => openItem(it.code)}
        accessibilityRole="link"
        accessibilityLabel={cap(it.name)}
        style={({ pressed }) => [styles.edgeMain, pressed && { opacity: 0.7 }]}>
        <ItemTile name={it.name} tier={it.tier} symbol={it.symbol} kind={it.kind} size="sm" />
        <Text style={styles.edgeName} numberOfLines={2}>
          {cap(it.name)}
        </Text>
      </Pressable>
      {edge.hasEvidence && (
        <Pressable
          onPress={onEvidence}
          accessibilityRole="button"
          accessibilityLabel={`Evidence for this link: ${edge.confidence}`}
          hitSlop={6}
          style={({ pressed }) => [styles.evb, { borderColor: c.line, backgroundColor: pressed ? c.soft : 'transparent' }]}>
          <View style={[styles.evDot, { backgroundColor: colour(edge.confidence) }]} />
          <Text variant="mono" style={styles.small}>
            {edge.confidence}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

function Origin({ item, chain }: { item: ExploreItem; chain: ExploreItem[] }) {
  const c = useTheme();
  return (
    <Card>
      <Text variant="heading" accessibilityRole="header">
        From the big bang to {item.name}
      </Text>
      <Text variant="muted">
        The most direct chain from the start of the universe, following what things are made from and, for living things, what they
        evolved from. Each step shows when it first appeared.
      </Text>
      <View style={{ marginTop: 6 }}>
        {chain.map((step, i) => {
          const last = i === chain.length - 1;
          return (
            <View key={step.code}>
              <Pressable
                onPress={last ? undefined : () => openItem(step.code)}
                disabled={last}
                accessibilityRole={last ? 'text' : 'link'}
                style={({ pressed }) => [styles.step, pressed && { opacity: 0.7 }]}>
                <ItemTile name={step.name} tier={step.tier} symbol={step.symbol} kind={step.kind} size="sm" />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontFamily: last ? Fonts.heavy : Fonts.bold }}>{step.name}</Text>
                  <Text variant="mono" style={styles.small}>
                    {formatFirstAppeared(step.firstAppeared)?.short ?? 'date unknown'}
                  </Text>
                </View>
              </Pressable>
              {!last && <View style={[styles.stepLine, { backgroundColor: c.line }]} />}
            </View>
          );
        })}
      </View>
    </Card>
  );
}

function ShareButton({ item }: { item: ExploreItem }) {
  const c = useTheme();
  const url = siteUrl(`/i/${item.slug}`);
  return (
    <Pressable
      onPress={() => Share.share({ message: `What is ${item.name} made of? ${url}`, url, title: `${cap(item.name)} · Made Of` }).catch(() => undefined)}
      accessibilityRole="button"
      accessibilityLabel={`Share ${item.name}`}
      hitSlop={8}
      style={styles.share}>
      <Svg width={22} height={22} viewBox="0 0 24 24" aria-hidden>
        <Path d="M12 3v12M7.5 7.5 12 3l4.5 4.5M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" fill="none" stroke={c.ink} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  small: { fontSize: 11, lineHeight: 15 },
  focus: {
    borderWidth: Border.width,
    borderColor: TileInk,
    borderRadius: Border.radius,
    padding: Spacing.four,
    gap: Spacing.three,
    boxShadow: `3px 3px 0 ${TileInk}`,
  },
  stats: { flexDirection: 'row', justifyContent: 'space-between' },
  statValue: { fontFamily: Fonts.heavy, fontSize: 22, lineHeight: 26, color: TileInk },
  statLabel: { fontFamily: Fonts.body, fontSize: 11, lineHeight: 14, color: TileInk },
  fhead: { alignItems: 'center', gap: 8 },
  fsym: { position: 'absolute', right: -6, bottom: -6, fontFamily: Fonts.monoMedium, fontSize: 12, color: TileInk, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: TileInk, paddingHorizontal: 4, borderRadius: 3, overflow: 'hidden' },
  fname: { fontFamily: Fonts.heavy, fontSize: 28, lineHeight: 32, color: TileInk, textAlign: 'center' },
  pills: { flexDirection: 'row', gap: 6 },
  pill: { fontFamily: Fonts.mono, fontSize: 10, letterSpacing: 0.8, textTransform: 'uppercase', color: TileInk, borderWidth: 1, borderColor: TileInk, borderRadius: 3, paddingHorizontal: 6, paddingVertical: 1, overflow: 'hidden' },
  pillTier: { backgroundColor: TileInk, color: '#FFFFFF' },
  fact: { fontFamily: Fonts.body, fontSize: 15, lineHeight: 22, color: TileInk },
  when: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', borderTopWidth: 1, borderTopColor: 'rgba(17,20,23,0.25)', paddingTop: 8, gap: 12 },
  whenLabel: { fontFamily: Fonts.body, fontSize: 13, color: TileInk },
  whenValue: { fontFamily: Fonts.bold, fontSize: 15, color: TileInk, flexShrink: 1, textAlign: 'right' },
  recipes: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  recipe: { borderWidth: Border.width, borderRadius: 3, paddingHorizontal: 12, minHeight: 40, justifyContent: 'center' },
  glabel: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 },
  edge: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  edgeMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6, minHeight: 52 },
  edgeName: { flexShrink: 1, fontFamily: Fonts.medium },
  evb: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, minHeight: 32 },
  evDot: { width: 10, height: 10, borderRadius: 5 },
  more: { paddingVertical: 8, alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  reportBtn: { alignSelf: 'flex-start', borderWidth: Border.width, borderRadius: 3, paddingHorizontal: 14, minHeight: 44, justifyContent: 'center' },
  step: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4 },
  stepLine: { width: 2, height: 10, marginLeft: 21 },
  share: { minWidth: 36, minHeight: 36, alignItems: 'center', justifyContent: 'center' },
});
