import type * as Kb from '@made-of/contract/admin-kb';
import { router, type Href } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Linking, Pressable, StyleSheet, Switch, TextInput, View } from 'react-native';
import Svg from 'react-native-svg';
import type { z } from 'zod';

import { Card } from '@/components/card';
import { Btn } from '@/components/feedback-sheet';
import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { Border, Fonts, Spacing, TierFill, type Tier } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { adminGet, adminWrite } from '@/lib/admin';
import { parsePictogram } from '@/lib/pictograms';
import { toast } from '@/lib/toast';
import { useFetch } from '@/lib/use-fetch';
import { PageHead } from '@/screens/account/page-parts';
import { renderNodes } from '@/screens/combine/tile';

import { failText, fmtWhen, Tag, Tags } from './queue-parts';

/**
 * Knowledge-base proposals on the phone (T-0740): the web's /admin/kb Inbox
 * and batch review, on the same routes. Agents (the KB MCP) never change the
 * knowledge base; they file proposals in batches, and nothing is written
 * until an admin approves it here or on the web. History, Audits, Tokens
 * and Revert stay on the web (the phone is the quick tool).
 */

type BatchList = z.infer<typeof Kb.KbBatchListResponse>;
type BatchRow = BatchList['batches'][number];
type BatchRes = z.infer<typeof Kb.KbBatchResponse>;
type Proposal = BatchRes['proposals'][number];
type Impact = z.infer<typeof Kb.KbImpactResponse>;
type Report = Impact['report'];
type ApproveRes = z.infer<typeof Kb.KbApproveResponse>;

const CLASS_WORD: Record<string, string> = { N: 'neutral', L: 'Link', C: 'Combine' };
/** Proposals an admin can still decide on. */
const DECIDABLE = new Set(['open', 'stale', 'failed']);

const batchPath = (id: string) => `/api/admin/kb/batches/${encodeURIComponent(id)}`;

function statusTone(s: string, c: ReturnType<typeof useTheme>): string {
  return ({ open: c.accent, applied: c.good, stale: c.warn, failed: c.bad, rejected: c.bad, withdrawn: c.muted } as Record<string, string>)[s] ?? c.muted;
}

function appliedText(res: ApproveRes): string {
  const n = (s: string) => res.outcomes.filter((o) => o.status === s).length;
  return (
    `Applied ${n('applied')}` +
    (n('stale') ? `, ${n('stale')} stale` : '') +
    (n('failed') ? `, ${n('failed')} failed` : '') +
    (res.invalidatedRuns ? `; ${res.invalidatedRuns} games ended` : '')
  );
}

/* ------------------------------------------------------------------ inbox */

export function KbInboxScreen() {
  const c = useTheme();
  const f = useFetch(() => adminGet<BatchList>('/api/admin/kb/batches?status=open&limit=100'), []);
  const [busy, setBusy] = useState<string | null>(null);

  /** Approve an all-neutral batch without opening it, as the web's InboxApprove:
   *  re-read it first and refuse if anything open now changes play. */
  async function approveNeutral(b: BatchRow) {
    setBusy(b.id);
    try {
      const { proposals } = await adminGet<BatchRes>(batchPath(b.id));
      const open = proposals.filter((p) => p.status === 'open');
      if (open.some((p) => p.playClass !== 'N')) {
        toast.error('This batch now changes play: open it to review.');
        return;
      }
      const res = await adminWrite<ApproveRes>('POST', `${batchPath(b.id)}/approve`, {
        proposals: open.map((p) => ({ id: p.id, revision: p.revision })),
      });
      toast.show(appliedText(res));
      f.retry();
    } catch (e) {
      toast.error(failText('Approve failed', e));
    } finally {
      setBusy(null);
    }
  }

  const batches = f.data?.batches ?? null;
  return (
    <Screen onRefresh={f.retry} refreshing={f.refreshing}>
      <PageHead
        kicker="Admin · Knowledge base"
        title="Proposals"
        intro="Agents never change the knowledge base: they file proposals here, and nothing is written until you approve it. A batch of neutral changes (facts, evidence, sources, pictograms) ends no game and can be approved from this list."
      />
      {!batches ? (
        <LoadState loading={f.loading} error={f.error} retry={f.retry} />
      ) : batches.length === 0 ? (
        <Card>
          <Text variant="muted">Nothing waiting. Proposals from agents land here.</Text>
        </Card>
      ) : (
        <View style={[styles.list, { borderColor: c.line }]}>
          {batches.map((b) => {
            const pending = (b.counts.open ?? 0) + (b.counts.stale ?? 0) + (b.counts.failed ?? 0);
            const counts = [
              `${b.counts.open ?? 0} open`,
              ...Object.entries(b.classes).map(([k, n]) => `${n} ${CLASS_WORD[k] ?? k}`),
              b.counts.stale ? `${b.counts.stale} stale` : null,
              b.counts.failed ? `${b.counts.failed} failed` : null,
              b.counts.applied ? `${b.counts.applied} applied` : null,
            ].filter(Boolean);
            return (
              <View key={b.id} style={[styles.row, { borderColor: c.line, backgroundColor: c.surface }]}>
                <Pressable
                  onPress={() => router.push(`/admin/kb/${b.id}` as Href)}
                  accessibilityRole="button"
                  accessibilityLabel={`${b.title}. ${counts.join(', ')}. Review ${pending}`}
                  style={({ pressed }) => [{ gap: 4, opacity: pressed ? 0.6 : 1 }]}>
                  <Text style={{ fontFamily: Fonts.bold, fontSize: 15, lineHeight: 20 }}>
                    {b.title}
                    {b.taskId ? <Text variant="mono" style={{ fontSize: 12 }}>  {b.taskId}</Text> : null}
                  </Text>
                  <Text variant="mono" style={{ fontSize: 11, lineHeight: 15 }}>
                    {counts.join(' · ')} · by {b.client} · {fmtWhen(b.createdAt)}
                  </Text>
                  {b.summary ? (
                    <Text variant="muted" numberOfLines={3} style={{ fontSize: 13, lineHeight: 18 }}>
                      {b.summary}
                    </Text>
                  ) : null}
                </Pressable>
                <View style={styles.actions}>
                  <Btn label={`Review ${pending}`} onPress={() => router.push(`/admin/kb/${b.id}` as Href)} />
                  {b.allNeutral && (b.counts.open ?? 0) > 0 ? (
                    <Btn
                      label={busy === b.id ? 'Applying…' : `Approve ${b.counts.open}`}
                      primary
                      disabled={busy !== null}
                      onPress={() => void approveNeutral(b)}
                    />
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      )}
    </Screen>
  );
}

/* ------------------------------------------------------------------ batch */

export function KbBatchScreen({ id }: { id: string }) {
  const c = useTheme();
  const f = useFetch(() => adminGet<BatchRes>(batchPath(id)), [id]);
  const data = f.data;
  const proposals = useMemo(() => data?.proposals ?? [], [data]);
  const open = useMemo(() => proposals.filter((p) => p.status === 'open'), [proposals]);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [seen, setSeen] = useState<BatchRes | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  // The selection the report was measured for: loading until it matches.
  const [reportFor, setReportFor] = useState<string | null>(null);
  const [ticked, setTicked] = useState(false);

  // Every open proposal starts picked, as the web; a reload re-picks.
  if (data && data !== seen) {
    setSeen(data);
    setPicked(new Set(data.proposals.filter((p) => p.status === 'open').map((p) => p.id)));
  }
  const sel = picked ?? new Set<string>();
  const pickedOpen = open.filter((p) => sel.has(p.id));
  const needsReport = pickedOpen.some((p) => p.playClass !== 'N');
  const selectionKey = pickedOpen.map((p) => `${p.id}:${p.revision}`).join(',');

  // The impact report follows the selection (T-0695): a subset is measured as that subset.
  useEffect(() => {
    if (!needsReport) return;
    let live = true;
    const ids = selectionKey
      .split(',')
      .map((x) => x.split(':')[0])
      .join(',');
    adminGet<Impact>(`${batchPath(id)}/impact?ids=${ids}`)
      .then((r) => {
        if (!live) return;
        setReport(r.report);
        setReportFor(selectionKey);
        setTicked(false);
      })
      .catch((e) => live && toast.error(failText('Impact report failed', e)));
    return () => {
      live = false;
    };
  }, [id, needsReport, selectionKey]);

  const loadingReport = needsReport && reportFor !== selectionKey;
  const shownReport = needsReport && !loadingReport ? report : null;
  const blocked = needsReport && (!report || loadingReport || report.blocking.length > 0 || (report.warnings.length > 0 && !ticked));
  const rejectable = proposals.filter((p) => sel.has(p.id) && DECIDABLE.has(p.status));

  const toggle = (pid: string) =>
    setPicked((s) => {
      const n = new Set(s ?? []);
      if (n.has(pid)) n.delete(pid);
      else n.add(pid);
      return n;
    });

  async function approve() {
    setBusy(true);
    try {
      const res = await adminWrite<ApproveRes>('POST', `${batchPath(id)}/approve`, {
        proposals: pickedOpen.map((p) => ({ id: p.id, revision: p.revision })),
        impactKey: shownReport?.key ?? null,
      });
      toast.show(appliedText(res));
      f.retry();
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

  async function reject() {
    setBusy(true);
    try {
      const res = await adminWrite<{ rejected: string[] }>('POST', `${batchPath(id)}/reject`, {
        proposals: rejectable.map((p) => p.id),
        note: note.trim(),
      });
      setNote('');
      toast.show(`Rejected ${res.rejected.length}`);
      f.retry();
    } catch (e) {
      toast.error(failText('Reject failed', e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen onRefresh={f.retry} refreshing={f.refreshing}>
      {!data ? (
        <LoadState loading={f.loading} error={f.error} retry={f.retry} />
      ) : (
        <>
          <PageHead
            kicker={`Proposals${data.batch.taskId ? ` · ${data.batch.taskId}` : ''}`}
            title={data.batch.title}
            intro={data.batch.summary ?? `Filed by ${data.batch.client}, ${fmtWhen(data.batch.createdAt)}.`}
          />
          <Card>
            <View style={{ gap: Spacing.two }}>
              <View style={styles.actions}>
                <Btn
                  label={busy ? 'Working…' : `Approve selected (${pickedOpen.length})`}
                  primary
                  disabled={busy || pickedOpen.length === 0 || blocked}
                  onPress={() => void approve()}
                />
              </View>
              <TextInput
                value={note}
                onChangeText={setNote}
                placeholder="Reason for rejecting (the agent reads it)"
                placeholderTextColor={c.muted}
                accessibilityLabel="Reason for rejecting"
                multiline
                style={[styles.input, { borderColor: c.line, backgroundColor: c.surface, color: c.ink }]}
              />
              <View style={styles.actions}>
                <Btn
                  label={`Reject selected (${rejectable.length})`}
                  tone="bad"
                  disabled={busy || rejectable.length === 0 || note.trim().length < 3}
                  onPress={() => void reject()}
                />
              </View>
            </View>
          </Card>
          {needsReport ? <ImpactCard report={shownReport} loading={loadingReport} ticked={ticked} onTick={setTicked} /> : null}
          {proposals.map((p) => (
            <ProposalCard key={p.id} p={p} data={data} picked={sel.has(p.id)} onToggle={() => toggle(p.id)} />
          ))}
        </>
      )}
    </Screen>
  );
}

/** The play-impact report (T-0695), as the web's ImpactPanel, shortened for a phone. */
function ImpactCard({ report, loading, ticked, onTick }: { report: Report | null; loading: boolean; ticked: boolean; onTick: (v: boolean) => void }) {
  const c = useTheme();
  if (loading || !report) {
    return (
      <Card>
        <Text variant="muted">Measuring what this changes in play…</Text>
      </Card>
    );
  }
  const changed = report.themes.filter((t) => t.changed);
  const delta = (a: number, b: number) => (a === b ? String(a) : `${a} → ${b}`);
  return (
    <Card>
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
        {report.notes.map((n, i) => (
          <Text key={`n${i}`} variant="muted" style={styles.small}>
            {n}
          </Text>
        ))}
        {report.blocking.length === 0 && report.warnings.length > 0 ? (
          <View style={styles.tick}>
            <Switch value={ticked} onValueChange={onTick} accessibilityLabel="I’ve read the warnings" />
            <Text style={styles.small}>I’ve read the warnings</Text>
          </View>
        ) : null}
      </View>
    </Card>
  );
}

function ProposalCard({ p, data, picked, onToggle }: { p: Proposal; data: BatchRes; picked: boolean; onToggle: () => void }) {
  const c = useTheme();
  const decidable = DECIDABLE.has(p.status);
  return (
    <Card>
      <View style={{ gap: Spacing.two, opacity: p.status === 'withdrawn' ? 0.6 : 1 }}>
        <View style={styles.head}>
          <Pressable
            onPress={onToggle}
            disabled={!decidable}
            hitSlop={8}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: picked, disabled: !decidable }}
            accessibilityLabel={`Select proposal ${p.seq}: ${p.view.title}`}
            style={[styles.box, { borderColor: decidable ? c.ink : c.line, backgroundColor: picked && decidable ? c.ink : 'transparent' }]}>
            {picked && decidable ? <Text style={{ color: c.surface, fontFamily: Fonts.bold, fontSize: 13, lineHeight: 16 }}>✓</Text> : null}
          </Pressable>
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text style={{ fontFamily: Fonts.bold, fontSize: 15, lineHeight: 20 }}>
              <Text variant="mono" style={{ fontSize: 12 }}>#{p.seq} </Text>
              {p.view.title}
            </Text>
            <Tags>
              <Tag label={p.status} tone={statusTone(p.status, c)} />
              <Tag label={`class ${p.playClass}`} />
              <Text variant="mono" style={{ fontSize: 11, lineHeight: 14 }}>
                {p.op}
                {p.revision > 1 ? ` · revision ${p.revision}` : ''}
              </Text>
            </Tags>
          </View>
        </View>
        {p.view.detail ? <Text variant="muted" style={styles.small}>{p.view.detail}</Text> : null}
        <Change p={p} data={data} />
        <Text style={styles.small}>
          <Text variant="muted" style={styles.small}>Why: </Text>
          {p.rationale}
        </Text>
        {p.sources.length > 0 ? (
          <View style={{ gap: 2 }}>
            <Text variant="muted" style={styles.small}>Read:</Text>
            {p.sources.map((code) => {
              const s = data.sources[code];
              const label = s ? `${s.title}${s.year ? ` (${s.year})` : ''}` : code;
              return s?.url ? (
                <Pressable key={code} onPress={() => void Linking.openURL(s.url!)} accessibilityRole="link" hitSlop={4}>
                  <Text style={[styles.small, { color: c.accent }]}>{label}</Text>
                </Pressable>
              ) : (
                <Text key={code} style={styles.small}>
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
    </Card>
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
function Change({ p, data }: { p: Proposal; data: BatchRes }) {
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

const styles = StyleSheet.create({
  list: { borderTopWidth: StyleSheet.hairlineWidth },
  row: { gap: Spacing.two, paddingHorizontal: Spacing.three, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  input: { borderWidth: Border.width, borderRadius: 3, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, fontFamily: Fonts.body, minHeight: 64 },
  small: { fontSize: 13, lineHeight: 18 },
  tick: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  head: { flexDirection: 'row', gap: Spacing.three, alignItems: 'flex-start' },
  box: { width: 22, height: 22, borderWidth: 1.5, borderRadius: 4, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  change: { gap: Spacing.two, borderLeftWidth: 2, paddingLeft: Spacing.two },
  picto: { width: 56, height: 56, borderWidth: 1.5, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
});
