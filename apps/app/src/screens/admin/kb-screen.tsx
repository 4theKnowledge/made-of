import type * as Kb from '@made-of/contract/admin-kb';
// The shared op words, by path until the app depends on @made-of/core (as previews-screen does).
import { waitingText } from '../../../../../packages/core/src/kb/op-words';
import { router, type Href } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Alert, View } from 'react-native';
import type { z } from 'zod';

import { Card } from '@/components/card';
import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { Segmented } from '@/components/segmented';
import { Text } from '@/components/text';
import { Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { adminGet, adminWrite } from '@/lib/admin';
import { haptic } from '@/lib/haptics';
import { toast } from '@/lib/toast';
import { useFetch } from '@/lib/use-fetch';
import { PageHead } from '@/screens/account/page-parts';

import { appliedText, batchPath, CLASS_WORD, KbGroup, KbRow, kbStyles, Lead, proposalHref, statusTone, useRefetchOnFocus, type ApproveRes, type BatchList, type BatchRes } from './kb-parts';
import { failText, fmtWhen } from './queue-parts';

/**
 * Knowledge-base proposals on the phone (T-0740): the web's /admin/kb Inbox
 * and batch review, on the same routes. Agents (the KB MCP) never change the
 * knowledge base; they file proposals in batches, and nothing is written
 * until an admin approves it here or on the web. Tabs as the web's cockpit
 * (T-0741) under a segmented switch (T-0759): Inbox, History (swipe to
 * Revert), Audits, and Tokens (swipe to Revoke). Minting a token stays on
 * the web. The batch and proposal screens are kb-batch-screen and
 * kb-proposal-screen.
 */

type BatchRow = BatchList['batches'][number];
type HistoryRes = z.infer<typeof Kb.KbHistoryResponse>;
type TrendsRes = z.infer<typeof Kb.KbAuditTrendsResponse>;
type Token = z.infer<typeof Kb.KbToken>;

const TABS = [
  { value: 'inbox', label: 'Inbox' },
  { value: 'history', label: 'History' },
  { value: 'audits', label: 'Audits' },
  { value: 'tokens', label: 'Tokens' },
] as const;
type Tab = (typeof TABS)[number]['value'];

const KB_INTRO = 'Agents never change the knowledge base: they file proposals here, and nothing is written until you approve it.';

/** The cockpit (T-0741): the web's four tabs over one screen. */
export function KbInboxScreen() {
  const [tab, setTab] = useState<Tab>('inbox');
  const head = (
    <>
      <PageHead kicker="Admin · Knowledge base" title="Proposals" intro={KB_INTRO} />
      <Segmented
        label="Show"
        options={TABS}
        value={tab}
        onChange={(v) => {
          haptic('pick');
          setTab(v);
        }}
      />
    </>
  );
  if (tab === 'history') return <HistoryTab head={head} />;
  if (tab === 'audits') return <AuditsTab head={head} />;
  if (tab === 'tokens') return <TokensTab head={head} />;
  return <InboxTab head={head} />;
}

function Empty({ text }: { text: string }) {
  return (
    <Card>
      <Text variant="muted">{text}</Text>
    </Card>
  );
}

/* ------------------------------------------------------------------ inbox */

function InboxTab({ head }: { head: ReactNode }) {
  const c = useTheme();
  const f = useFetch(() => adminGet<BatchList>('/api/admin/kb/batches?status=open&limit=100'), []);
  useRefetchOnFocus(f.retry);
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
      haptic('approve');
      toast.show(appliedText(res));
      f.retry();
    } catch (e) {
      toast.error(failText('Approve failed', e));
    } finally {
      setBusy(null);
    }
  }

  function confirmApprove(b: BatchRow) {
    const n = b.counts.open ?? 0;
    Alert.alert(`Approve ${n} proposal${n === 1 ? '' : 's'}?`, `${b.title}. All neutral: no game changes.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Approve', onPress: () => void approveNeutral(b) },
    ]);
  }

  const batches = f.data?.batches ?? null;
  return (
    <Screen onRefresh={f.retry} refreshing={f.refreshing}>
      {head}
      {!batches ? (
        <LoadState loading={f.loading} error={f.error} retry={f.retry} />
      ) : batches.length === 0 ? (
        <Empty text="Nothing waiting. Proposals from agents land here." />
      ) : (
        <View style={{ gap: Spacing.two }}>
          <KbGroup>
            {batches.map((b, i) => {
              const pending = (b.counts.open ?? 0) + (b.counts.stale ?? 0) + (b.counts.failed ?? 0);
              // What's waiting, in words (T-0760); an older server sends no ops.
              const what = b.ops ? waitingText(b.ops) : Object.entries(b.classes).map(([k, n]) => `${n} ${CLASS_WORD[k] ?? k}`).join(', ');
              const plays = (b.classes.L ?? 0) + (b.classes.C ?? 0);
              const meta = [b.client, fmtWhen(b.createdAt)];
              const quick = b.allNeutral && (b.counts.open ?? 0) > 0 && busy === null;
              return (
                <KbRow
                  key={b.id}
                  first={i === 0}
                  onPress={() => router.push(`/admin/kb/${b.id}` as Href)}
                  label={`${b.title}. ${pending} to decide: ${what}.${plays ? ` ${plays} change play.` : ''} ${meta.join(', ')}`}
                  left={quick ? { label: `Approve ${b.counts.open}`, color: c.good, run: () => confirmApprove(b) } : null}>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text numberOfLines={2} style={kbStyles.rowTitle}>
                      {b.title}
                    </Text>
                    <Text style={[kbStyles.small, { color: c.accent }]}>
                      <Text style={[kbStyles.small, { fontFamily: Fonts.bold, color: c.accent }]}>{busy === b.id ? 'Applying…' : `${pending} to decide`}</Text>
                      {busy === b.id || !what ? '' : `: ${what}`}
                      {plays && busy !== b.id ? <Text style={[kbStyles.small, { color: c.warn }]}>{` · ${plays} change${plays === 1 ? 's' : ''} play`}</Text> : null}
                    </Text>
                    <Text variant="mono" numberOfLines={1} style={kbStyles.rowMeta}>
                      {meta.join(' · ')}
                    </Text>
                    {b.summary ? (
                      <Text variant="muted" numberOfLines={2} style={kbStyles.small}>
                        {b.summary}
                      </Text>
                    ) : null}
                  </View>
                </KbRow>
              );
            })}
          </KbGroup>
          {batches.some((b) => b.allNeutral) ? (
            <Text variant="muted" style={kbStyles.small}>
              Swipe right on an all-neutral batch to approve it without opening it.
            </Text>
          ) : null}
        </View>
      )}
    </Screen>
  );
}

/* ---------------------------------------------------------------- history */

function HistoryTab({ head }: { head: ReactNode }) {
  const c = useTheme();
  const f = useFetch(() => adminGet<HistoryRes>('/api/admin/kb/history?limit=100'), []);
  useRefetchOnFocus(f.retry);

  /** Undo an applied proposal (the web's RevertButton): a neutral one is undone
   *  at once; one that changes play is filed as a new proposal to review. */
  function revert(p: HistoryRes['proposals'][number]) {
    Alert.alert('Revert this change?', p.view.title, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Revert',
        style: 'destructive',
        onPress: async () => {
          try {
            const r = await adminWrite<{ applied: boolean; batchId: string }>('POST', `/api/admin/kb/proposals/${encodeURIComponent(p.id)}/revert`, {});
            haptic('reject');
            if (r.applied) {
              toast.show('Reverted');
              f.retry();
            } else {
              toast.show('Filed the undo as a new proposal: review its impact');
              router.push(`/admin/kb/${r.batchId}` as Href);
            }
          } catch (e) {
            toast.error(failText('Revert failed', e));
          }
        },
      },
    ]);
  }

  const rows = f.data?.proposals ?? null;
  return (
    <Screen onRefresh={f.retry} refreshing={f.refreshing}>
      {head}
      {!rows ? (
        <LoadState loading={f.loading} error={f.error} retry={f.retry} />
      ) : rows.length === 0 ? (
        <Empty text="No decisions yet." />
      ) : (
        <KbGroup>
          {rows.map((p, i) => {
            const meta = [p.status, fmtWhen(p.updatedAt), p.op, p.revertOf ? 'a revert' : null].filter(Boolean);
            return (
              <KbRow
                key={p.id}
                first={i === 0}
                onPress={() => router.push(proposalHref(p.batchId, p.id) as Href)}
                label={`${p.view.title}. ${meta.join(', ')}`}
                right={p.canRevert ? { label: 'Revert', color: c.bad, run: () => revert(p) } : null}>
                <Lead view={p.view} op={p.op} />
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text numberOfLines={2} style={kbStyles.rowTitle}>
                    {p.view.title}
                  </Text>
                  <Text variant="mono" numberOfLines={1} style={[kbStyles.rowMeta, { color: statusTone(p.status, c) }]}>
                    {meta.join(' · ')}
                  </Text>
                  {p.reviewNote ? (
                    <Text variant="muted" numberOfLines={2} style={kbStyles.small}>
                      “{p.reviewNote}”
                    </Text>
                  ) : null}
                </View>
              </KbRow>
            );
          })}
        </KbGroup>
      )}
    </Screen>
  );
}

/* ----------------------------------------------------------------- audits */

function AuditsTab({ head }: { head: ReactNode }) {
  const c = useTheme();
  const f = useFetch(() => adminGet<TrendsRes>('/api/admin/kb/audit-trends'), []);
  const rows = f.data?.trends ?? null;
  return (
    <Screen onRefresh={f.retry} refreshing={f.refreshing}>
      {head}
      {!rows ? (
        <LoadState loading={f.loading} error={f.error} retry={f.retry} />
      ) : (
        <KbGroup>
          {rows.map((t, i) => {
            const delta = t.weekAgo === null ? null : t.total - t.weekAgo;
            const tone = delta === null || delta === 0 ? c.muted : delta < 0 ? c.good : c.bad;
            const codes = Object.entries(t.byCode)
              .map(([k, n]) => `${k} ${n}`)
              .join(' · ');
            const trend = delta === null ? 'No record a week back yet' : `${delta > 0 ? '+' : ''}${delta} since ${t.weekAgoDay}`;
            return (
              <KbRow key={t.audit} first={i === 0} label={`${t.audit}: ${t.total}. ${trend}`}>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text variant="mono" style={{ fontSize: 13 }}>
                    {t.audit}
                  </Text>
                  <Text style={[kbStyles.small, { color: tone }]}>{trend}</Text>
                  {codes ? (
                    <Text variant="muted" style={kbStyles.small}>
                      {codes}
                    </Text>
                  ) : null}
                </View>
                <Text style={{ fontFamily: Fonts.bold, fontSize: 18 }}>{t.total}</Text>
              </KbRow>
            );
          })}
        </KbGroup>
      )}
    </Screen>
  );
}

/* ----------------------------------------------------------------- tokens */

/** Tokens the KB MCP uses in production (T-0690): see and revoke. Minting
 *  shows a secret once, so it stays on the web. */
function TokensTab({ head }: { head: ReactNode }) {
  const c = useTheme();
  const f = useFetch(() => adminGet<{ tokens: Token[] }>('/api/admin/kb/tokens'), []);
  const [rows, setRows] = useState<Token[] | null>(null);
  const [seen, setSeen] = useState<typeof f.data>(null);
  if (f.data !== seen) {
    setSeen(f.data);
    setRows(f.data?.tokens ?? null);
  }

  function revoke(t: Token) {
    Alert.alert('Revoke this token?', `${t.label}. Anything using it stops working at once.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Revoke',
        style: 'destructive',
        onPress: async () => {
          try {
            const res = await adminWrite<{ token: Token }>('POST', `/api/admin/kb/tokens/${encodeURIComponent(t.id)}/revoke`, {});
            setRows((rs) => (rs ?? []).map((r) => (r.id === t.id ? res.token : r)));
            haptic('reject');
            toast.show('Revoked');
          } catch (e) {
            toast.error(failText('Revoke failed', e));
          }
        },
      },
    ]);
  }

  return (
    <Screen onRefresh={f.retry} refreshing={f.refreshing}>
      {head}
      {!rows ? (
        <LoadState loading={f.loading} error={f.error} retry={f.retry} />
      ) : rows.length === 0 ? (
        <Empty text="No tokens." />
      ) : (
        <KbGroup>
          {rows.map((t, i) => {
            const when = `Made ${fmtWhen(t.createdAt)} · ${t.state === 'revoked' ? `revoked ${fmtWhen(t.revokedAt)}` : `expires ${fmtWhen(t.expiresAt)}`}${
              t.lastUsedAt ? ` · last used ${fmtWhen(t.lastUsedAt)}` : ' · never used'
            }`;
            return (
              <KbRow
                key={t.id}
                first={i === 0}
                dim={t.state !== 'active'}
                label={`${t.label}, ${t.state}. ${when}`}
                right={t.state === 'active' ? { label: 'Revoke', color: c.bad, run: () => revoke(t) } : null}>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text numberOfLines={1} style={kbStyles.rowTitle}>
                    {t.label}
                  </Text>
                  <Text variant="mono" numberOfLines={1} style={[kbStyles.rowMeta, { color: t.state === 'active' ? c.good : c.muted }]}>
                    {t.state} · {t.scopes.join(' ')}
                    {t.owner ? ` · ${t.owner}` : ''}
                  </Text>
                  <Text variant="muted" style={kbStyles.small}>
                    {when}
                  </Text>
                </View>
              </KbRow>
            );
          })}
        </KbGroup>
      )}
      <Text variant="muted" style={kbStyles.small}>
        Tokens let the KB MCP read and propose in production. Mint one on the website: its secret is shown once. Swipe left to revoke.
      </Text>
    </Screen>
  );
}
