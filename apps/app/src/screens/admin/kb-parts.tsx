import type * as Kb from '@made-of/contract/admin-kb';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Switch, TextInput, View } from 'react-native';
import ReanimatedSwipeable, { SwipeDirection, type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Svg, { Path } from 'react-native-svg';
import type { z } from 'zod';

import { Card } from '@/components/card';
import { Btn } from '@/components/feedback-sheet';
import { ItemTile } from '@/components/item-tile';
import { Text } from '@/components/text';
import { Border, Fonts, Spacing, TierFill, type Tier } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { adminGet, adminWrite } from '@/lib/admin';
import { haptic } from '@/lib/haptics';
import { parsePictogram } from '@/lib/pictograms';
import { toast, TOAST_MS } from '@/lib/toast';
import { renderNodes } from '@/screens/combine/tile';

import { failText, FieldLabel, FormSheet, Tag, Tags } from './queue-parts';

/**
 * Pieces of the phone's KB proposal screens (T-0740, made native in
 * T-0759): grouped rows that swipe, the proposal's own view, and the
 * approve and reject flows the batch and proposal screens share.
 */

export type BatchList = z.infer<typeof Kb.KbBatchListResponse>;
export type BatchRes = z.infer<typeof Kb.KbBatchResponse>;
export type Proposal = BatchRes['proposals'][number];
export type View_ = Proposal['view'];
type Impact = z.infer<typeof Kb.KbImpactResponse>;
type Report = Impact['report'];
export type ApproveRes = z.infer<typeof Kb.KbApproveResponse>;

export const CLASS_WORD: Record<string, string> = { N: 'neutral', L: 'Link', C: 'Combine' };
/** Proposals an admin can still decide on. */
export const DECIDABLE = new Set(['open', 'stale', 'failed']);

export const batchPath = (id: string) => `/api/admin/kb/batches/${encodeURIComponent(id)}`;
export const proposalHref = (batchId: string, id: string) => `/admin/kb/${batchId}/${id}`;

export function statusTone(s: string, c: ReturnType<typeof useTheme>): string {
  return ({ open: c.accent, applied: c.good, stale: c.warn, failed: c.bad, rejected: c.bad, withdrawn: c.muted } as Record<string, string>)[s] ?? c.muted;
}

export function appliedText(res: ApproveRes): string {
  const n = (s: string) => res.outcomes.filter((o) => o.status === s).length;
  return (
    `Applied ${n('applied')}` +
    (n('stale') ? `, ${n('stale')} stale` : '') +
    (n('failed') ? `, ${n('failed')} failed` : '') +
    (res.invalidatedRuns ? `; ${res.invalidatedRuns} games ended` : '')
  );
}

/** Refetch when the screen comes back into view (after a pushed proposal
 *  was decided), not on the first focus, which the fetch already covers. */
export function useRefetchOnFocus(retry: () => void) {
  const first = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (first.current) {
        first.current = false;
        return;
      }
      retry();
    }, [retry]),
  );
}

/* ------------------------------------------------------------------- rows */

/** One card of hairline-separated rows, as Account's grouped lists. */
export function KbGroup({ children }: { children: ReactNode }) {
  return <Card style={styles.group}>{children}</Card>;
}

export interface SwipeAction {
  /** Shown on the panel the swipe reveals, and read out as a VoiceOver action. */
  label: string;
  color: string;
  run: () => void;
}

/**
 * A row in a KbGroup. A swipe past the panel's threshold runs that side's
 * action on release, as Mail (T-0759): `left` is revealed by swiping
 * right, `right` by swiping left. VoiceOver gets both as actions.
 */
export function KbRow({
  first,
  onPress,
  left,
  right,
  chevron = !!onPress,
  label,
  children,
  dim,
}: {
  first?: boolean;
  onPress?: () => void;
  left?: SwipeAction | null;
  right?: SwipeAction | null;
  chevron?: boolean;
  label: string;
  children: ReactNode;
  dim?: boolean;
}) {
  const c = useTheme();
  const ref = useRef<SwipeableMethods>(null);
  const actions = [left, right].filter((a): a is SwipeAction => !!a);
  const row = (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={label}
      accessibilityActions={actions.map((a) => ({ name: a.label, label: a.label }))}
      onAccessibilityAction={(e) => actions.find((a) => a.label === e.nativeEvent.actionName)?.run()}
      style={({ pressed }) => [
        styles.row,
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
        { backgroundColor: pressed ? c.soft : c.surface },
      ]}>
      <View style={[styles.rowBody, dim && { opacity: 0.6 }]}>{children}</View>
      {chevron ? (
        <Text style={{ fontFamily: Fonts.bold, color: c.muted }} aria-hidden>
          ›
        </Text>
      ) : null}
    </Pressable>
  );
  if (!left && !right) return row;
  const panel = (a: SwipeAction, side: 'left' | 'right') => (
    <View style={[styles.panel, { backgroundColor: a.color, alignItems: side === 'left' ? 'flex-start' : 'flex-end' }]}>
      <Text style={[styles.panelText, { color: c.bg }]}>{a.label}</Text>
    </View>
  );
  return (
    <ReanimatedSwipeable
      ref={ref}
      friction={1.4}
      leftThreshold={PANEL_W * 0.75}
      rightThreshold={PANEL_W * 0.75}
      renderLeftActions={left ? () => panel(left, 'left') : undefined}
      renderRightActions={right ? () => panel(right, 'right') : undefined}
      onSwipeableWillOpen={(d) => {
        const a = d === SwipeDirection.RIGHT ? left : right;
        ref.current?.close();
        if (!a) return;
        haptic('swipe');
        a.run();
      }}>
      {row}
    </ReanimatedSwipeable>
  );
}
const PANEL_W = 112;

/** A row's lead: the item's tile, a link's two tiles, or the op's short name. */
export function Lead({ view, op }: { view: View_; op: string }) {
  const c = useTheme();
  if (view.ends) {
    return (
      <View style={styles.lead}>
        <View style={styles.pair}>
          <ItemTile name={view.ends.from.name} tier={view.ends.from.tier as Tier} symbol={view.ends.from.symbol} kind={view.ends.from.kind} px={28} />
          <ItemTile name={view.ends.to.name} tier={view.ends.to.tier as Tier} symbol={view.ends.to.symbol} kind={view.ends.to.kind} px={28} />
        </View>
      </View>
    );
  }
  if (view.tile) {
    return (
      <View style={styles.lead}>
        <ItemTile name={view.tile.name} tier={view.tile.tier as Tier} symbol={view.tile.symbol} kind={view.tile.kind} size="xs" />
      </View>
    );
  }
  const family = op.split('.')[0] ?? op;
  return (
    <View style={styles.lead}>
      <View style={[styles.opBox, { borderColor: c.line }]}>
        <Text variant="mono" style={{ fontSize: 10, color: c.muted }}>
          {(OP_SHORT[family] ?? family.slice(0, 3)).toUpperCase()}
        </Text>
      </View>
    </View>
  );
}
const OP_SHORT: Record<string, string> = { source: 'src', evidence: 'ev', link: 'lnk', item: 'itm', recipe: 'rcp', theme: 'thm' };

/** The select mode's circle, as Mail's. */
export function SelectMark({ on, disabled }: { on: boolean; disabled?: boolean }) {
  const c = useTheme();
  return (
    <View
      style={[
        styles.mark,
        { borderColor: disabled ? c.line : on ? c.accent : c.muted, backgroundColor: on && !disabled ? c.accent : 'transparent' },
      ]}>
      {on && !disabled ? <Text style={{ color: c.bg, fontFamily: Fonts.bold, fontSize: 13, lineHeight: 16 }}>✓</Text> : null}
    </View>
  );
}

/** Select mode's header button (T-0760): a checked box to start, a filled
 *  check to finish. The ring is the item header's icon button (44pt). */
export function SelectToggle({ on, onPress }: { on: boolean; onPress: () => void }) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={on ? 'Done selecting' : 'Select proposals'}
      hitSlop={4}
      style={({ pressed }) => [
        styles.iconBtn,
        { marginRight: Platform.OS === 'web' ? Spacing.three : 0 },
        { borderColor: on ? c.ink : c.line, backgroundColor: on ? c.ink : pressed ? c.soft : 'transparent' },
      ]}>
      <Svg width={20} height={20} viewBox="0 0 24 24" aria-hidden>
        <Path d={on ? DONE_ICON : SELECT_ICON} fill="none" stroke={on ? c.bg : c.ink} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    </Pressable>
  );
}
const SELECT_ICON = 'M9 11l3 3 8-8M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9';
const DONE_ICON = 'M5 12.5l4.5 4.5L19 7';

/* --------------------------------------------------------------- decisions */

/**
 * Approve and reject, shared by the batch and proposal screens (T-0759).
 * A neutral approval goes at once (one proposal can be undone from the
 * toast); one that changes play opens the impact report first, measured
 * for exactly those proposals. Rejecting asks for the reason in a sheet,
 * since the agent reads it. `onChanged` refetches; `onDecided` hears the
 * ids that were decided.
 */
export function useDecide(batchId: string, { onChanged, onDecided }: { onChanged: () => void; onDecided?: (ids: string[]) => void }) {
  const c = useTheme();
  const [busy, setBusy] = useState(false);
  const [impactFor, setImpactFor] = useState<Proposal[] | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [ticked, setTicked] = useState(false);
  const [rejectFor, setRejectFor] = useState<Proposal[] | null>(null);
  const [note, setNote] = useState('');

  async function revert(id: string) {
    try {
      const r = await adminWrite<{ applied: boolean }>('POST', `/api/admin/kb/proposals/${encodeURIComponent(id)}/revert`, {});
      haptic('reject');
      toast.show(r.applied ? 'Undone' : 'Filed the undo as a new proposal to review');
      onChanged();
    } catch (e) {
      toast.error(failText('Undo failed', e));
    }
  }

  async function send(ps: Proposal[], impactKey: string | null) {
    setBusy(true);
    try {
      const res = await adminWrite<ApproveRes>('POST', `${batchPath(batchId)}/approve`, {
        proposals: ps.map((p) => ({ id: p.id, revision: p.revision })),
        impactKey,
      });
      haptic('approve');
      setImpactFor(null);
      const one = ps.length === 1 && ps[0].playClass === 'N' && res.outcomes[0]?.status === 'applied' ? ps[0] : null;
      if (one) toast.show(appliedText(res), { action: { label: 'Undo', onPress: () => void revert(one.id) }, ms: TOAST_MS });
      else toast.show(appliedText(res));
      onDecided?.(ps.map((p) => p.id));
      onChanged();
    } catch (e) {
      // The report changed under us (or blocks): the server sends the new one.
      const body = (e as { body?: { report?: Report } }).body;
      if (body?.report) {
        setReport(body.report);
        setTicked(false);
      }
      toast.error(failText('Approve failed', e));
    } finally {
      setBusy(false);
    }
  }

  function approve(ps: Proposal[]) {
    const open = ps.filter((p) => p.status === 'open');
    if (open.length === 0 || busy) return;
    if (open.every((p) => p.playClass === 'N')) {
      void send(open, null);
      return;
    }
    setReport(null);
    setTicked(false);
    setImpactFor(open);
    adminGet<Impact>(`${batchPath(batchId)}/impact?ids=${open.map((p) => p.id).join(',')}`)
      .then((r) => setReport(r.report))
      .catch((e) => {
        setImpactFor(null);
        toast.error(failText('Impact report failed', e));
      });
  }

  function reject(ps: Proposal[]) {
    const decidable = ps.filter((p) => DECIDABLE.has(p.status));
    if (decidable.length > 0 && !busy) setRejectFor(decidable);
  }

  async function sendReject() {
    if (!rejectFor) return;
    setBusy(true);
    try {
      const res = await adminWrite<{ rejected: string[] }>('POST', `${batchPath(batchId)}/reject`, {
        proposals: rejectFor.map((p) => p.id),
        note: note.trim(),
      });
      haptic('reject');
      setRejectFor(null);
      setNote('');
      toast.show(`Rejected ${res.rejected.length}`);
      onDecided?.(res.rejected);
      onChanged();
    } catch (e) {
      toast.error(failText('Reject failed', e));
    } finally {
      setBusy(false);
    }
  }

  const blocked = !report || report.blocking.length > 0 || (report.warnings.length > 0 && !ticked);
  const n = (ps: Proposal[] | null) => ps?.length ?? 0;
  const sheets = (
    <>
      <FormSheet open={impactFor !== null} title={`Approve ${n(impactFor)}`} onDismiss={() => setImpactFor(null)}>
        <ImpactBody report={report} ticked={ticked} onTick={setTicked} />
        <Btn
          label={busy ? 'Applying…' : `Approve ${n(impactFor)}`}
          primary
          disabled={busy || blocked}
          onPress={() => impactFor && void send(impactFor, report?.key ?? null)}
        />
      </FormSheet>
      <FormSheet open={rejectFor !== null} title={`Reject ${n(rejectFor)}`} onDismiss={() => setRejectFor(null)}>
        {rejectFor?.length === 1 ? <Text variant="muted">{rejectFor[0].view.title}</Text> : null}
        <FieldLabel>Why (the agent reads it)</FieldLabel>
        <TextInput
          value={note}
          onChangeText={setNote}
          placeholder="Reason for rejecting"
          placeholderTextColor={c.muted}
          accessibilityLabel="Reason for rejecting"
          multiline
          autoFocus
          style={[styles.input, { borderColor: c.line, backgroundColor: c.bg, color: c.ink }]}
        />
        <Btn
          label={busy ? 'Rejecting…' : `Reject ${n(rejectFor)}`}
          tone="bad"
          disabled={busy || note.trim().length < 3}
          onPress={() => void sendReject()}
        />
      </FormSheet>
    </>
  );
  return { approve, reject, busy, sheets };
}

/** The play-impact report (T-0695), as the web's ImpactPanel, shortened for a phone. */
function ImpactBody({ report, ticked, onTick }: { report: Report | null; ticked: boolean; onTick: (v: boolean) => void }) {
  const c = useTheme();
  if (!report) return <Text variant="muted">Measuring what this changes in play…</Text>;
  const changed = report.themes.filter((t) => t.changed);
  const delta = (a: number, b: number) => (a === b ? String(a) : `${a} → ${b}`);
  return (
    <View style={{ gap: Spacing.two }}>
      <Text variant="kicker">What this changes in play</Text>
      {report.blocking.length > 0 ? (
        <View style={{ gap: 2 }}>
          <Text style={{ fontFamily: Fonts.bold, color: c.bad }}>Blocks approval</Text>
          {report.blocking.map((x, i) => (
            <Text key={`b${i}`} style={styles.small}>
              • {x.message}
            </Text>
          ))}
        </View>
      ) : null}
      {report.warnings.length > 0 ? (
        <View style={{ gap: 2 }}>
          <Text style={{ fontFamily: Fonts.bold, color: c.warn }}>Warnings</Text>
          {report.warnings.map((x, i) => (
            <Text key={`w${i}`} style={styles.small}>
              • {x.message}
            </Text>
          ))}
        </View>
      ) : null}
      {changed.map((t) => (
        <Text key={t.theme} style={styles.small}>
          <Text style={{ fontFamily: Fonts.bold }}>{t.label}</Text>: members {delta(t.members.before, t.members.after)}, recipes{' '}
          {delta(t.recipes.before, t.recipes.after)}
          {t.unbuildable.length ? `, ${t.unbuildable.length} unbuildable` : ''}
        </Text>
      ))}
      {changed.length === 0 ? <Text variant="muted" style={styles.small}>No theme changes.</Text> : null}
      <Text variant="muted" style={styles.small}>
        {report.activeRuns > 0 ? `Approving ends ${report.activeRuns} game${report.activeRuns === 1 ? '' : 's'} in progress (banked first).` : 'No game in progress is affected.'}
      </Text>
      {report.notes.map((x, i) => (
        <Text key={`n${i}`} variant="muted" style={styles.small}>
          {x}
        </Text>
      ))}
      {report.blocking.length === 0 && report.warnings.length > 0 ? (
        <View style={styles.tick}>
          <Switch value={ticked} onValueChange={onTick} accessibilityLabel="I’ve read the warnings" />
          <Text style={styles.small}>I’ve read the warnings</Text>
        </View>
      ) : null}
    </View>
  );
}

/* ----------------------------------------------------------- the proposal */

/** Everything about one proposal: what it changes, why, what it cites. */
export function ProposalBody({ p, data }: { p: Proposal; data: Pick<BatchRes, 'items' | 'sources'> }) {
  const c = useTheme();
  return (
    <View style={{ gap: Spacing.three }}>
      <Tags>
        <Tag label={p.status} tone={statusTone(p.status, c)} />
        {p.playClass !== 'N' ? <Tag label={`changes ${CLASS_WORD[p.playClass]}`} tone={c.warn} /> : <Tag label="neutral" />}
        <Text variant="mono" style={{ fontSize: 11, lineHeight: 14 }}>
          {p.op}
          {p.revision > 1 ? ` · revision ${p.revision}` : ''}
        </Text>
      </Tags>
      {p.view.detail ? <Text variant="muted" style={styles.small}>{p.view.detail}</Text> : null}
      {p.view.ends ? <LinkEnds ends={p.view.ends} /> : null}
      {p.view.citedBy ? <CitedBy titles={p.view.citedBy} /> : null}
      <Change p={p} data={data} />
      <View style={{ gap: 2 }}>
        <Text variant="kicker">Why</Text>
        <Text style={styles.body}>{p.rationale}</Text>
      </View>
      {p.sources.length > 0 ? (
        <View style={{ gap: 4 }}>
          <Text variant="kicker">Read</Text>
          {p.sources.map((code) => {
            const s = data.sources[code];
            const label = s ? `${s.title}${s.year ? ` (${s.year})` : ''}` : code;
            return s?.url ? (
              <Pressable key={code} onPress={() => void Linking.openURL(s.url!)} accessibilityRole="link" hitSlop={4}>
                <Text style={[styles.body, { color: c.accent }]}>{label}</Text>
              </Pressable>
            ) : (
              <Text key={code} style={styles.body}>
                {label}
              </Text>
            );
          })}
        </View>
      ) : null}
      {p.statusReason ? <Text style={[styles.small, { color: statusTone(p.status, c) }]}>{p.statusReason}</Text> : null}
      {p.reviewNote ? (
        <Text style={styles.small}>
          <Text variant="muted" style={styles.small}>Review note: </Text>
          {p.reviewNote}
        </Text>
      ) : null}
    </View>
  );
}

/** One value in words: item ids become their names, lists join, objects show as JSON. */
function show(v: unknown, items: BatchRes['items']): string {
  if (v === null || v === undefined || v === '') return '(none)';
  if (typeof v === 'string') return items?.[v] ? `${items[v].name}${items[v].status === 'new' ? ' (new)' : ''}` : v;
  if (Array.isArray(v)) return v.length ? v.map((x) => show(x, items)).join(', ') : '(none)';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** The change, field by field: before → after (the web draws richer views per op;
 *  this is the same data, plainly). Pictograms are drawn. */
function Change({ p, data }: { p: Proposal; data: Pick<BatchRes, 'items' | 'sources'> }) {
  const c = useTheme();
  const keys = [...new Set([...Object.keys(p.payload), ...Object.keys(p.expected)])].filter(
    (k) => JSON.stringify(p.payload[k]) !== JSON.stringify(p.expected[k]) || !(k in p.expected),
  );
  if (keys.length === 0) return null;
  const tier = (p.view.tile?.tier ?? 'N') as Tier;
  return (
    <View style={[styles.change, { borderColor: c.line }]}>
      {keys.map((k) =>
        k === 'pictogram' ? (
          <View key={k} style={{ gap: 4 }}>
            <Text variant="mono" style={{ fontSize: 11 }}>pictogram</Text>
            <View style={{ flexDirection: 'row', gap: Spacing.three }}>
              <Picto label={p.expected.pictogram ? 'Now' : "Now (its kind's)"} svg={(p.expected.pictogram as string | null) ?? p.view.tile?.fallback ?? null} tier={tier} />
              <Picto label={p.status === 'applied' ? 'Applied' : 'Proposed'} svg={(p.payload.pictogram as string | null) ?? null} tier={tier} />
            </View>
          </View>
        ) : (
          <View key={k} style={{ gap: 2 }}>
            <Text variant="mono" style={{ fontSize: 11 }}>{k}</Text>
            {k in p.expected ? (
              <Text variant="muted" style={[styles.small, { textDecorationLine: 'line-through' }]}>
                {show(p.expected[k], data.items)}
              </Text>
            ) : null}
            <Text style={styles.small}>{show(p.payload[k], data.items)}</Text>
          </View>
        ),
      )}
    </View>
  );
}

type Ends = NonNullable<View_['ends']>;

/** The link a proposal applies to (T-0753): its two items as tiles with the
 *  link's word between, so it reads at a glance. */
function LinkEnds({ ends }: { ends: Ends }) {
  return (
    <View style={styles.ends} accessible accessibilityLabel={`${ends.from.name} ${ends.word} ${ends.to.name}`}>
      <End t={ends.from} />
      <Text variant="muted" style={[styles.small, styles.endWord]}>{ends.word}</Text>
      <End t={ends.to} />
    </View>
  );
}

function End({ t }: { t: Ends['from'] }) {
  return (
    <View style={styles.end}>
      <ItemTile name={t.name} tier={t.tier as Tier} symbol={t.symbol} kind={t.kind} size="sm" />
      <Text numberOfLines={2} style={[styles.small, { textAlign: 'center' }]}>{t.name}</Text>
    </View>
  );
}

/** A source's uses (T-0753, T-0776): a new source is tied to nothing by
 *  itself; the evidence that cites it, and the proposals that list it as
 *  their source, say what it's for. */
const CITED_SHOWN = 5;
function CitedBy({ titles }: { titles: string[] }) {
  const c = useTheme();
  if (titles.length === 0) {
    return <Text style={[styles.small, { color: c.bad }]}>Nothing in this batch uses this source, so approving it changes nothing anyone sees.</Text>;
  }
  return (
    <View style={{ gap: 2 }}>
      <Text variant="kicker">Used by</Text>
      {titles.slice(0, CITED_SHOWN).map((t) => (
        <Text key={t} style={styles.small}>· {t}</Text>
      ))}
      {titles.length > CITED_SHOWN ? <Text variant="muted" style={styles.small}>and {titles.length - CITED_SHOWN} more</Text> : null}
    </View>
  );
}

function Picto({ label, svg, tier }: { label: string; svg: string | null; tier: Tier }) {
  const c = useTheme();
  return (
    <View style={{ gap: 4, alignItems: 'center' }}>
      <Text variant="muted" style={{ fontSize: 11 }}>{label}</Text>
      <View style={[styles.picto, { backgroundColor: TierFill[tier] ?? TierFill.N, borderColor: c.ink }]}>
        {svg ? (
          <Svg width={40} height={40} viewBox="0 0 32 32" aria-hidden>
            {renderNodes(parsePictogram(svg))}
          </Svg>
        ) : (
          <Text variant="muted" style={{ fontSize: 10 }}>none</Text>
        )}
      </View>
    </View>
  );
}

export const kbStyles = StyleSheet.create({
  rowTitle: { fontFamily: Fonts.bold, fontSize: 15, lineHeight: 20 },
  rowMeta: { fontSize: 11, lineHeight: 15 },
  small: { fontSize: 13, lineHeight: 18 },
});

const styles = StyleSheet.create({
  group: { paddingVertical: 0, paddingHorizontal: 0, gap: 0, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, minHeight: 60, paddingVertical: 12, paddingHorizontal: Spacing.four },
  rowBody: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  panel: { width: PANEL_W, justifyContent: 'center', paddingHorizontal: Spacing.four },
  panelText: { fontFamily: Fonts.bold, fontSize: 15 },
  lead: { width: 60, alignItems: 'center', justifyContent: 'center' },
  pair: { flexDirection: 'row', gap: 2 },
  opBox: { width: 36, height: 36, borderWidth: 1, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  iconBtn: { width: 44, height: 44, borderRadius: 22, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  mark: { width: 22, height: 22, borderWidth: 1.5, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  input: { borderWidth: Border.width, borderRadius: 3, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, fontFamily: Fonts.body, minHeight: 96, textAlignVertical: 'top' },
  small: { fontSize: 13, lineHeight: 18 },
  body: { fontSize: 15, lineHeight: 22 },
  tick: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  change: { gap: Spacing.two, borderLeftWidth: 2, paddingLeft: Spacing.two },
  ends: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.two },
  end: { flex: 1, minWidth: 0, alignItems: 'center', gap: 4 },
  endWord: { paddingTop: 14, flexShrink: 0 },
  picto: { width: 56, height: 56, borderWidth: 1.5, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
});
