import { BottomSheet, RNHostView } from '@expo/ui';
import { Pressable, StyleSheet, View } from 'react-native';

import { ItemTile } from '@/components/item-tile';
import { Text } from '@/components/text';
import { Border, Fonts, Spacing, TierName } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { ExploreEdge } from '@/lib/api';
import { CONFIDENCE, formatFirstAppeared, kindLabel, REL } from '@/lib/taxonomy';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The fact's first sentence, split as the web's ChipTip does. */
const firstSentence = (fact: string) => (fact ? (fact.split(/(?<=\.)\s/)[0] ?? fact) : '');

export interface ChipTarget {
  edge: ExploreEdge;
  dir: 'up' | 'down';
  /** The focus item's name, for "iron ore · made from → steel". */
  focusName: string;
}

/**
 * The web's chip hover tip (ChipTip.tsx) for a phone: a long press on a
 * chip opens this sheet (D21: no popovers). Same content (tile and name,
 * tier and kind, the fact's first sentence, when it first appeared and the
 * link's evidence level), plus the two things a tap on the web does from
 * there: open the item, or open the link's evidence.
 */
export function ChipSheet({
  target,
  onClose,
  onOpen,
  onEvidence,
}: {
  target: ChipTarget | null;
  onClose: () => void;
  onOpen: (t: ChipTarget) => void;
  onEvidence: (t: ChipTarget) => void;
}) {
  const c = useTheme();
  return (
    <BottomSheet isPresented={target !== null} onDismiss={onClose} containerColor={c.surface}>
      <RNHostView matchContents={{ vertical: true }}>{target ? <Body t={target} onOpen={onOpen} onEvidence={onEvidence} onClose={onClose} /> : <View />}</RNHostView>
    </BottomSheet>
  );
}

function Body({
  t,
  onOpen,
  onEvidence,
  onClose,
}: {
  t: ChipTarget;
  onOpen: (t: ChipTarget) => void;
  onEvidence: (t: ChipTarget) => void;
  onClose: () => void;
}) {
  const c = useTheme();
  const it = t.edge.item;
  const yr = formatFirstAppeared(it.firstAppeared);
  const extras: string[] = [];
  if (yr) extras.push(yr.short);
  if (t.edge.hasEvidence) extras.push(`evidence: ${CONFIDENCE[t.edge.confidence].label.toLowerCase()}`);
  const rel = REL[t.edge.type][t.dir].toLowerCase();
  const sentence = firstSentence(it.fact);
  return (
    <View style={styles.body} testID="chip-sheet" accessibilityViewIsModal onAccessibilityEscape={onClose}>
      <Text variant="kicker" style={{ color: c.muted }}>
        {t.dir === 'up' ? `${it.name} · ${rel} → ${t.focusName}` : `${t.focusName} · ${rel} → ${it.name}`}
      </Text>
      <View style={styles.head}>
        <ItemTile name={it.name} tier={it.tier} symbol={it.symbol} kind={it.kind} size="sm" />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontFamily: Fonts.heavy, fontSize: 20, lineHeight: 24 }}>{cap(it.name)}</Text>
          <Text variant="mono" style={{ fontSize: 12 }}>
            {TierName[it.tier]} · {it.subkindLabel ?? kindLabel(it.kind)}
          </Text>
        </View>
      </View>
      {sentence ? <Text>{sentence}</Text> : null}
      {extras.length > 0 ? (
        <Text variant="mono" style={{ fontSize: 12 }}>
          {extras.join(' · ')}
        </Text>
      ) : null}
      <View style={styles.actions}>
        <Pressable
          onPress={() => onOpen(t)}
          accessibilityRole="button"
          style={({ pressed }) => [styles.btn, { borderColor: c.ink, backgroundColor: pressed ? c.soft : c.selected }]}>
          <Text style={{ fontFamily: Fonts.bold, fontSize: 14, color: c.onSelected }}>Open {it.name}</Text>
        </Pressable>
        {t.edge.hasEvidence && (
          <Pressable
            onPress={() => onEvidence(t)}
            accessibilityRole="button"
            style={({ pressed }) => [styles.btn, { borderColor: c.ink, backgroundColor: pressed ? c.soft : c.surface }]}>
            <Text style={{ fontFamily: Fonts.bold, fontSize: 14 }}>Evidence</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: Spacing.three, padding: Spacing.five, paddingBottom: Spacing.six },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  btn: { borderWidth: Border.width, borderRadius: 3, paddingHorizontal: 14, minHeight: 44, justifyContent: 'center' },
});
