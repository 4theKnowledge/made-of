import { BottomSheet, RNHostView } from '@expo/ui';
import { useEffect } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { ToastHost } from '@/components/toast';
import { Border, Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, type LinkEvidence, type LinkType } from '@/lib/api';
import { openWeb } from '@/lib/site';
import { toast } from '@/lib/toast';
import { CONFIDENCE, REL, type Confidence } from '@/lib/taxonomy';
import { useFetch } from '@/lib/use-fetch';

export interface EvidenceTarget {
  linkCode: string;
  type: LinkType;
  confidence: Confidence;
  /** Which side of the item the link sits on, for the "x made from y" phrasing. */
  direction: 'up' | 'down';
  fromName: string;
  toName: string;
}

/** The colour for a confidence level, as the web's `--good` / `--tC` / `--warn` / `--bad`. */
export function useConfidenceColour() {
  const c = useTheme();
  return (conf: Confidence) => {
    const tone = CONFIDENCE[conf].tone;
    return tone === 'strong' ? c.tierText.C : c[tone];
  };
}

/**
 * The web's evidence drawer (EvidenceDrawer.tsx) as a bottom sheet: the
 * pair and relation, the link's confidence, each piece of evidence for or
 * against with numbered source refs, then the sources (tap one to open it).
 * One link's evidence per request.
 */
export function EvidenceSheet({ target, onClose }: { target: EvidenceTarget | null; onClose: () => void }) {
  const c = useTheme();
  return (
    <BottomSheet isPresented={target !== null} onDismiss={onClose} containerColor={c.surface} snapPoints={['half', 'full']}>
      <RNHostView matchContents={{ vertical: false }}>
        {target ? (
          <View style={{ flex: 1 }}>
            <Body target={target} onClose={onClose} />
            {/* The sheet covers the app's toast host, so it has its own (C70). */}
            <ToastHost inSheet />
          </View>
        ) : (
          <View />
        )}
      </RNHostView>
    </BottomSheet>
  );
}

function Body({ target, onClose }: { target: EvidenceTarget; onClose: () => void }) {
  const c = useTheme();
  const colour = useConfidenceColour();
  const ev = useFetch(() => api.evidence(target.linkCode), [target.linkCode]);
  // A load error is an alert toast with Try again (C70); the pair, the
  // confidence and the note stay in the sheet. Closing the sheet takes the
  // toast with it.
  const failed = ev.refreshing ? null : ev.error;
  const retry = ev.retry;
  useEffect(() => {
    if (!failed) return;
    const id = toast.error('Couldn’t load the evidence.', { action: { label: 'Try again', onPress: retry } });
    return () => toast.dismiss(id);
  }, [failed, retry]);
  const cf = CONFIDENCE[target.confidence];
  const rel = REL[target.type][target.direction].toLowerCase();

  // Number each source once, in order of first mention, as the web does.
  const sources: LinkEvidence['evidence'][number]['sources'] = [];
  for (const e of ev.data?.evidence ?? []) for (const s of e.sources) if (!sources.some((x) => x.id === s.id)) sources.push(s);
  const num = (id: string) => sources.findIndex((s) => s.id === id) + 1;

  return (
    <ScrollView
      contentContainerStyle={styles.body}
      testID="evidence-sheet"
      accessibilityLabel="Evidence for a link"
      accessibilityViewIsModal
      onAccessibilityEscape={onClose}>
      {/* No Close button (C46): swipe down, tap the dimmed page or VoiceOver's escape. */}
      <Text variant="kicker" style={{ color: c.muted }}>
        Evidence for a link
      </Text>
      <View style={styles.pair} accessible accessibilityRole="header" accessibilityLabel={`${target.fromName} ${rel} ${target.toName}`}>
        <Pill name={target.fromName} />
        <Text variant="mono">{rel}</Text>
        <Pill name={target.toName} />
      </View>

      <View style={[styles.conf, { borderColor: colour(target.confidence) }]} accessible accessibilityLabel={`Confidence: ${cf.label}. ${cf.desc}`}>
        <View style={[styles.dot, { backgroundColor: colour(target.confidence) }]} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontFamily: Fonts.bold }}>{cf.label}</Text>
          <Text variant="muted">{cf.desc}</Text>
        </View>
      </View>

      {ev.loading || (ev.error && ev.refreshing) ? (
        <ActivityIndicator color={c.ink} style={{ padding: 16 }} />
      ) : ev.error ? null : ev.data && ev.data.evidence.length > 0 ? (
        <>
          <Text variant="kicker" accessibilityRole="header" style={{ color: c.muted }}>
            Evidence
          </Text>
          {ev.data.evidence.map((e, i) => (
            <View key={i} style={[styles.item, { borderColor: c.line }]}>
              <View style={styles.itemHead}>
                <Text
                  variant="mono"
                  style={[styles.stance, { color: e.stance === 'contradicts' ? c.bad : c.good, borderColor: e.stance === 'contradicts' ? c.bad : c.good }]}>
                  {e.stance === 'contradicts' ? 'Against' : 'For'}
                </Text>
                <Text variant="mono">{e.type}</Text>
              </View>
              <Text>
                {e.summary}
                {e.sources.map((s) => (
                  <Text key={s.id} variant="mono" style={{ color: c.accent, fontSize: 11 }}>
                    {' '}[{num(s.id)}]
                  </Text>
                ))}
              </Text>
            </View>
          ))}
          {sources.length > 0 && (
            <>
              <Text variant="kicker" accessibilityRole="header" style={{ color: c.muted }}>
                Sources
              </Text>
              {sources.map((s, i) => (
                <Pressable
                  key={s.id}
                  disabled={!s.url}
                  onPress={() => s.url && openWeb(s.url)}
                  accessibilityRole={s.url ? 'link' : 'text'}
                  style={({ pressed }) => [styles.source, pressed && { backgroundColor: c.soft }]}>
                  <Text variant="mono" style={{ width: 24 }}>
                    {i + 1}.
                  </Text>
                  <Text style={{ flex: 1, fontSize: 14, lineHeight: 20 }}>
                    {s.authors ? `${s.authors} ` : ''}
                    {s.year ? `(${s.year}) ` : ''}
                    <Text style={{ fontSize: 14, color: s.url ? c.accent : c.ink, textDecorationLine: s.url ? 'underline' : 'none' }}>{s.title}</Text>
                    {s.published ? <Text style={{ fontSize: 14, fontStyle: 'italic' }}>. {s.published}</Text> : null}.
                  </Text>
                </Pressable>
              ))}
            </>
          )}
        </>
      ) : (
        <Text variant="muted">No evidence attached to this link yet.</Text>
      )}

      <Text variant="muted" style={{ fontSize: 12 }}>
        Researched by Claude from web sources. Not yet reviewed by a person.
      </Text>
    </ScrollView>
  );
}

function Pill({ name }: { name: string }) {
  const c = useTheme();
  return (
    <View style={[styles.pill, { borderColor: c.ink, backgroundColor: c.bg }]}>
      <Text style={{ fontFamily: Fonts.bold, fontSize: 14 }}>{name}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: Spacing.three, paddingBottom: Spacing.six },
  pair: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  pill: { borderWidth: Border.width, borderRadius: 3, paddingHorizontal: 10, paddingVertical: 4 },
  conf: { flexDirection: 'row', alignItems: 'center', gap: 12, borderLeftWidth: 4, paddingLeft: 12, paddingVertical: 4 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  item: { gap: 6, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10 },
  itemHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stance: { fontSize: 11, borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, overflow: 'hidden' },
  source: { flexDirection: 'row', gap: 4, paddingVertical: 6, borderRadius: 3 },
});
