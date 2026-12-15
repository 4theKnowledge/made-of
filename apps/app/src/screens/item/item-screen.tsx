import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, Share, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Card } from '@/components/card';
import { FeedbackSheet, type FeedbackPrefill } from '@/components/feedback-sheet';
import { ItemTile } from '@/components/item-tile';
import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { refreshBanner } from '@/components/site-banner';
import { Text } from '@/components/text';
import { Border, Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, ApiError, type ExploreEdge, type ExploreItem, type ExploreView } from '@/lib/api';
import { SITE_URL, siteUrl } from '@/lib/site';
import { formatFirstAppeared } from '@/lib/taxonomy';
import { useFetch } from '@/lib/use-fetch';
import { Bowtie } from '@/screens/item/bowtie';
import { ChipSheet, type ChipTarget } from '@/screens/item/chip-sheet';
import { EvidenceSheet, type EvidenceTarget } from '@/screens/item/evidence-sheet';
import { LinkList } from '@/screens/item/link-list';
import { NotOnTheMap } from '@/screens/item/not-found';

// The shared share-text builder, by path until the app depends on @made-of/core (as screens/combine/core.ts does).
import { itemSharePayload } from '../../../../../packages/core/src/explore/share';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const openItem = (code: string) => router.push({ pathname: '/item/[code]', params: { code } });

/**
 * One item's neighbourhood: the web's Explore page (/explore/[slug]) at its
 * phone size. The bowtie (what it takes, the focus card, what it leads to,
 * wires between), the same links written out as rows (relation, confidence,
 * sources; a row opens its evidence), and the chain from the big bang (vertical). The web's
 * "Something off about X? Report it." is the header's flag, beside Share.
 * Chips open their item in this tab's stack; a long press shows the web's
 * hover tip as a sheet; evidence dots open the link's sources.
 */
export function ItemScreen() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const view = useFetch(() => api.view(code), [code]);
  const v = view.data;
  const [report, setReport] = useState<FeedbackPrefill | null>(null);
  const [evidence, setEvidence] = useState<EvidenceTarget | null>(null);
  const [tip, setTip] = useState<ChipTarget | null>(null);
  const evidenceFor = (e: ExploreEdge, dir: 'up' | 'down', focusName: string) =>
    setEvidence({
      linkCode: e.linkCode,
      type: e.type,
      confidence: e.confidence,
      direction: dir,
      fromName: dir === 'up' ? e.item.name : focusName,
      toName: dir === 'up' ? focusName : e.item.name,
    });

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
          headerRight: v
            ? () => (
                <View style={styles.headerRight}>
                  <HeaderIcon
                    label={`Report something off about ${v.item.name}`}
                    d={FLAG}
                    onPress={() =>
                      setReport({ type: 'report', payload: { category: 'item_wrong', itemId: v.item.slug, recipeInputs: [v.item.name] } })
                    }
                  />
                  <ShareButton item={v.item} />
                </View>
              )
            : undefined,
        }}
      />
      {!v ? (
        view.error instanceof ApiError && view.error.status === 404 ? (
          <NotOnTheMap />
        ) : (
          <LoadState {...view} />
        )
      ) : (
        <Body
          key={v.item.code}
          v={v}
          onEvidence={(e, dir) => evidenceFor(e, dir, v.item.name)}
          onTip={(edge, dir) => setTip({ edge, dir, focusName: v.item.name })}
        />
      )}
      <FeedbackSheet
        open={report !== null}
        initial={report ?? undefined}
        onDismiss={() => setReport(null)}
        url={v ? siteUrl(`/explore/${v.item.slug}`) : undefined}
      />
      <EvidenceSheet target={evidence} onClose={() => setEvidence(null)} />
      <ChipSheet
        target={tip}
        onClose={() => setTip(null)}
        onOpen={(t) => {
          setTip(null);
          openItem(t.edge.item.code);
        }}
        onEvidence={(t) => {
          // One sheet at a time: iOS ignores a sheet presented while another closes.
          setTip(null);
          setTimeout(() => evidenceFor(t.edge, t.dir, t.focusName), 350);
        }}
      />
    </Screen>
  );
}

function Body({
  v,
  onEvidence,
  onTip,
}: {
  v: ExploreView;
  onEvidence: (e: ExploreEdge, dir: 'up' | 'down') => void;
  onTip: (e: ExploreEdge, dir: 'up' | 'down') => void;
}) {
  return (
    <>
      <Bowtie v={v} onOpen={(e) => openItem(e.item.code)} onTip={onTip} onEvidence={onEvidence} />

      <LinkList v={v} onOpen={(e) => openItem(e.item.code)} onEvidence={onEvidence} />

      {v.originChain.length > 1 && <Origin item={v.item} chain={v.originChain} />}

      {v.addedAt ? (
        <Text variant="muted" style={styles.added}>
          Added {addedText(v.addedAt)}
        </Text>
      ) : null}
    </>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "14 Dec 2026", on the player's own calendar (T-0792). */
function addedText(iso: string): string {
  const d = new Date(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/**
 * The chain from the big bang to this item, top to bottom: one row per step
 * (tile, name, when it first appeared), joined by a line. Every step but
 * this item opens its own page.
 */
function Origin({ item, chain }: { item: ExploreItem; chain: ExploreItem[] }) {
  const c = useTheme();
  return (
    <Card>
      <Text variant="heading" accessibilityRole="header">
        From the big bang to {item.name}
      </Text>
      <Text variant="muted" style={{ fontSize: 13, lineHeight: 18 }} numberOfLines={1}>
        The most direct path.
      </Text>
      <View style={styles.chain} testID="origin-chain">
        {chain.map((step, i) => {
          const last = i === chain.length - 1;
          return (
            <View key={step.code}>
              <Pressable
                onPress={last ? undefined : () => openItem(step.code)}
                disabled={last}
                accessibilityRole={last ? 'text' : 'link'}
                accessibilityLabel={`Step ${i + 1} of ${chain.length}: ${step.name}, ${formatFirstAppeared(step.firstAppeared)?.label ?? 'date not yet known'}`}
                style={({ pressed }) => [styles.step, pressed && { backgroundColor: c.soft }]}>
                <ItemTile name={step.name} tier={step.tier} symbol={step.symbol} kind={step.kind} px={32} flat />
                <View style={{ flex: 1 }}>
                  <Text style={last ? styles.stepEnd : styles.stepName}>{step.name}</Text>
                  <Text variant="mono" style={styles.small}>
                    {formatFirstAppeared(step.firstAppeared)?.short ?? 'date unknown'}
                  </Text>
                </View>
              </Pressable>
              {!last && <View style={[styles.stepLine, { backgroundColor: c.ink }]} />}
            </View>
          );
        })}
      </View>
    </Card>
  );
}

const FLAG = 'M5 21V4M5 4h11l-2 4 2 4H5';
const SHARE = 'M12 3v12M7.5 7.5 12 3l4.5 4.5M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7';

/** A header button in the game headers' style (Link's ? and Combine's chips): a 44pt ring around a 20pt line icon. */
function HeaderIcon({ label, d, onPress }: { label: string; d: string; onPress: () => void }) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      style={({ pressed }) => [styles.iconBtn, { borderColor: c.line, backgroundColor: pressed ? c.soft : 'transparent' }]}>
      <Svg width={20} height={20} viewBox="0 0 24 24" aria-hidden>
        <Path d={d} fill="none" stroke={c.ink} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    </Pressable>
  );
}

/**
 * The public `/i/<slug>` page with the question as text, from the shared
 * builder `/admin/share` previews. iOS takes the URL on its own (it becomes
 * the rich link; in the message too it would show twice); Android takes one
 * string, as Link's share does.
 */
function ShareButton({ item }: { item: ExploreItem }) {
  const { text, url, title } = itemSharePayload(item, SITE_URL);
  return (
    <HeaderIcon
      label={`Share ${item.name}`}
      d={SHARE}
      onPress={() =>
        Share.share(Platform.OS === 'ios' ? { message: text, url, title } : { message: `${text}\n${url}`, title }).catch(() => undefined)
      }
    />
  );
}

const styles = StyleSheet.create({
  small: { fontSize: 11, lineHeight: 15 },
  // The quiet foot of the page: when the item went live (T-0792).
  added: { fontSize: 13, lineHeight: 18, textAlign: 'center' },
  chain: { marginTop: 4, marginHorizontal: -8 },
  step: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 3, minHeight: 44 },
  // Centred under the 32pt tile (8pt row padding + 16 - 1).
  stepLine: { width: 2, height: 12, marginLeft: 23, opacity: 0.35 },
  stepName: { fontFamily: Fonts.bold, fontSize: 14.5, lineHeight: 18 },
  stepEnd: { fontFamily: Fonts.heavy, fontSize: 17, lineHeight: 20 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, marginRight: Platform.OS === 'web' ? Spacing.three : 0 },
  iconBtn: { width: 44, height: 44, borderRadius: 22, borderWidth: Border.width, alignItems: 'center', justifyContent: 'center' },
});
