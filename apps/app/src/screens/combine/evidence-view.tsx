import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { Fonts, type Palette } from '@/constants/theme';
import { openWeb } from '@/lib/site';

import type { CardEvidence, CardLink, CatalogItem } from './api';
import { RecipeChip } from './chips';
import { cap } from './format';
import { CbButton } from './sheets';

/**
 * The detail card's Evidence view (T-0762): what the knowledge base says
 * about how this was made, for the recipes the card shows. Each part
 * reads "made from flour", with its confidence, the evidence in a line
 * or two, and its sources, which open in the in-app browser. Text that
 * would name something the player hasn't found comes withheld from the
 * server and says so.
 */

export type EvidenceState = { data: CardEvidence | null; error: boolean };

/** The card's switch between how it's made and its evidence, in the
 *  History sheet's segmented style. */
export function CardViewSwitch({ value, onChange, colors }: { value: 'made' | 'evidence'; onChange: (v: 'made' | 'evidence') => void; colors: Palette }) {
  const opts = [
    ['made', 'How it’s made'],
    ['evidence', 'Evidence'],
  ] as const;
  return (
    <View style={[styles.seg, { borderColor: colors.ink }]} accessibilityRole="radiogroup" accessibilityLabel="Show">
      {opts.map(([k, label], i) => (
        <Pressable
          key={k}
          onPress={() => onChange(k)}
          accessibilityRole="radio"
          accessibilityState={{ checked: value === k }}
          testID={`combine-detail-view-${k}`}
          style={[styles.segBtn, i > 0 && { borderLeftWidth: 1.5, borderLeftColor: colors.ink }, { backgroundColor: value === k ? colors.ink : colors.surface }]}>
          <Text variant="mono" style={{ fontSize: 11, letterSpacing: 0.4, textTransform: 'uppercase', color: value === k ? colors.bg : colors.ink }}>
            {label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const CONFIDENCE: Record<CardLink['confidence'], string> = {
  established: 'Established',
  strong: 'Strong evidence',
  debated: 'Debated',
  hypothesis: 'Hypothesis',
};

export function EvidenceView({
  state,
  out,
  items,
  colors,
  onItem,
  onRetry,
}: {
  state: EvidenceState | null;
  out: string;
  items: ReadonlyMap<string, CatalogItem>;
  colors: Palette;
  onItem: (id: string) => void;
  onRetry: () => void;
}) {
  if (!state || (!state.data && !state.error)) return <ActivityIndicator color={colors.muted} style={{ marginVertical: 16 }} />;
  if (!state.data) {
    return (
      <View style={{ gap: 8, alignSelf: 'stretch' }}>
        <Text variant="muted" style={{ textAlign: 'center' }}>
          Couldn’t load the evidence.
        </Text>
        <CbButton label="Try again" onPress={onRetry} colors={colors} />
      </View>
    );
  }
  const e = state.data;
  const recipes = e.recipes.filter((r) => r.links.length > 0);
  if (recipes.length === 0 && e.links.length === 0) {
    return (
      <Text style={[styles.note, { color: colors.muted, textAlign: 'center' }]}>
        {e.known ? 'Nothing on record yet for the recipes you’ve found.' : 'Find this first to see its evidence.'}
      </Text>
    );
  }
  return (
    <View style={styles.wrap} testID="combine-detail-evidence">
      {recipes.map((r) => (
        <View key={r.recipeId} style={[styles.recipe, { borderColor: r.used ? colors.accent : colors.line }]}>
          <RecipeChip center parts={r.all} out={out} items={items} colors={colors} onItem={onItem} />
          {r.links.map((l, i) => (
            <LinkBlock key={`${l.item}-${i}`} l={l} items={items} colors={colors} />
          ))}
        </View>
      ))}
      {e.links.length > 0 ? (
        <View style={[styles.recipe, { borderColor: colors.line }]}>
          {e.links.map((l, i) => (
            <LinkBlock key={`${l.item}-${i}`} l={l} items={items} colors={colors} />
          ))}
        </View>
      ) : null}
      {e.withheld > 0 ? (
        <Text style={[styles.note, { color: colors.muted }]}>
          {e.withheld === 1 ? 'One note is hidden' : `${e.withheld} notes are hidden`} until you find what {e.withheld === 1 ? 'it mentions' : 'they mention'}.
        </Text>
      ) : null}
    </View>
  );
}

function LinkBlock({ l, items, colors }: { l: CardLink; items: ReadonlyMap<string, CatalogItem>; colors: Palette }) {
  const name = cap(items.get(l.item)?.name ?? '');
  const shaky = l.confidence === 'debated' || l.confidence === 'hypothesis';
  return (
    <View style={styles.link}>
      <View style={styles.linkHead}>
        <Text style={[styles.linkTitle, { color: colors.ink }]}>
          {cap(l.word)} {name.toLowerCase()}
        </Text>
        <View style={[styles.conf, { borderColor: shaky ? colors.bad : colors.line }]}>
          <Text variant="mono" style={{ fontSize: 10, color: shaky ? colors.bad : colors.muted, textTransform: 'uppercase', letterSpacing: 0.4 }}>
            {CONFIDENCE[l.confidence]}
          </Text>
        </View>
      </View>
      {l.note ? <Text style={[styles.note, { color: colors.ink }]}>{l.note}</Text> : null}
      {l.evidence.map((ev, i) => (
        <View key={i} style={{ gap: 2 }}>
          {ev.summary ? (
            <Text style={[styles.note, { color: colors.ink }]}>
              {ev.stance === 'contradicts' ? <Text style={[styles.note, { fontFamily: Fonts.bold, color: colors.bad }]}>Against: </Text> : null}
              {ev.summary}
            </Text>
          ) : (
            <Text style={[styles.note, { color: colors.muted, fontStyle: 'italic' }]}>Hidden until you find what it mentions.</Text>
          )}
          {ev.sources.map((s, k) => {
            const label = `${s.title}${s.year ? ` (${s.year})` : ''}`;
            return s.url ? (
              <Pressable key={k} onPress={() => void openWeb(s.url!)} accessibilityRole="link" accessibilityHint="Opens the source" hitSlop={4}>
                <Text style={[styles.source, { color: colors.accent }]}>{label} ↗</Text>
              </Pressable>
            ) : (
              <Text key={k} style={[styles.source, { color: colors.muted }]}>
                {label}
              </Text>
            );
          })}
        </View>
      ))}
      {l.evidence.length === 0 && !l.note ? <Text style={[styles.note, { color: colors.muted }]}>No evidence recorded yet.</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  seg: { flexDirection: 'row', borderWidth: 1.5, borderRadius: 4, overflow: 'hidden', alignSelf: 'stretch' },
  segBtn: { flex: 1, minHeight: 36, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  wrap: { alignSelf: 'stretch', gap: 10 },
  recipe: { borderWidth: 1.5, borderRadius: 4, padding: 10, gap: 10 },
  link: { gap: 4 },
  linkHead: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  linkTitle: { fontFamily: Fonts.bold, fontSize: 14, lineHeight: 19 },
  conf: { borderWidth: 1, borderRadius: 3, paddingHorizontal: 5, paddingVertical: 1 },
  note: { fontSize: 13.5, lineHeight: 19 },
  source: { fontFamily: Fonts.mono, fontSize: 12, lineHeight: 17 },
});
