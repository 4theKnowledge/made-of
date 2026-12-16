import { BottomSheet, RNHostView } from '@expo/ui';
import type * as Contract from '@made-of/contract';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import type { z } from 'zod';

import { Card } from '@/components/card';
import { Btn } from '@/components/feedback-sheet';
import { ItemTile } from '@/components/item-tile';
import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { SearchField } from '@/components/search-field';
import { Segmented } from '@/components/segmented';
import { Text } from '@/components/text';
import { ToastHost } from '@/components/toast';
import { Fonts, Spacing, TierName } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { adminGet, adminWrite } from '@/lib/admin';
import { kindLabel } from '@/lib/taxonomy';
import { toast } from '@/lib/toast';
import { useFetch } from '@/lib/use-fetch';
import { PageHead } from '@/screens/account/page-parts';

import { cap, failText, fmtDate, fmtWhen, Tag, Tags } from './queue-parts';

type Row = z.infer<typeof Contract.ReviewItemRow>;
type Status = z.infer<typeof Contract.ReviewItemStatus>;
type Detail = z.infer<(typeof Contract.ReviewItemDetail)['response']>;
type Written = z.infer<(typeof Contract.ReviewItemWrite)['response']>;

/** Let the sheet go before pushing a page under it. */
const SHEET_GAP_MS = 350;

/** The server's list cap per status (`GET /api/admin/items`). */
const LIMIT = 200;

type Filter = 'all' | 'draft' | 'review';

async function loadQueue(): Promise<Row[]> {
  const [draft, review] = await Promise.all(
    (['draft', 'review'] as const).map((s) =>
      adminGet<z.infer<(typeof Contract.ReviewItemsList)['response']>>(`/api/admin/items?status=${s}&limit=${LIMIT}`),
    ),
  );
  return [...draft.items, ...review.items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * A status change, through the web admin's own routes: publish and
 * unpublish (the tree and item editor's buttons, which reload the graph
 * and end affected runs) and the item form's PATCH for review.
 */
function setStatus(id: string, to: Status): Promise<Written> {
  const path = `/api/admin/items/${encodeURIComponent(id)}`;
  if (to === 'live') return adminWrite<Written>('POST', `${path}/publish`);
  if (to === 'draft') return adminWrite<Written>('POST', `${path}/unpublish`);
  return adminWrite<Written>('PATCH', path, { status: to });
}

/**
 * The review queue (runbook Phase 4b step 4, T-0604): every draft and
 * review item, newest change first, with a search and a Draft / Review
 * filter. Tap one for its details and to move it: Publish to live, or
 * between review and draft. Publishing toasts an Undo that puts it back.
 * Admin data is read fresh each time (no device cache).
 */
export function ReviewScreen() {
  const c = useTheme();
  const f = useFetch(loadQueue, []);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [seen, setSeen] = useState<Row[] | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Row | null>(null);

  // Local edits sit on top of the last load; a fresh load replaces them.
  if (f.data !== seen) {
    setSeen(f.data);
    setRows(f.data);
  }

  const counts = useMemo(() => {
    const n = { draft: 0, review: 0 };
    for (const r of rows ?? []) if (r.status !== 'live') n[r.status]++;
    return n;
  }, [rows]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (rows ?? []).filter((r) => (filter === 'all' || r.status === filter) && (!needle || r.name.includes(needle)));
  }, [rows, filter, q]);

  async function move(row: Row, to: Status) {
    const from = row.status;
    try {
      const res = await setStatus(row.id, to);
      const next: Row = { ...row, status: res.item.status, updatedAt: res.item.updatedAt };
      setRows((rs) => {
        const rest = (rs ?? []).filter((r) => r.id !== row.id);
        return next.status === 'live' ? rest : [next, ...rest];
      });
      setOpen(null);
      if (to === 'live') {
        toast.show(`${cap(row.name)} is live.`, {
          ms: 8000,
          action: from === 'live' ? undefined : { label: 'Undo', onPress: () => void move(next, from) },
        });
      } else {
        toast.show(`${cap(row.name)} moved to ${to}.`);
      }
    } catch (e) {
      toast.error(failText(to === 'live' ? 'Publish failed' : 'Update failed', e));
    }
  }

  return (
    <Screen onRefresh={f.retry} refreshing={f.refreshing}>
      <PageHead
        kicker="Admin · Review"
        title="Review queue"
        intro="Draft and review items waiting to go live. Publishing reloads the graph so the item shows at once."
      />
      {!rows ? (
        <LoadState loading={f.loading} error={f.error} retry={f.retry} />
      ) : (
        <View style={{ gap: Spacing.three }}>
          <Segmented
            label="Status"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: `All ${counts.draft + counts.review}` },
              { value: 'draft', label: `Draft ${counts.draft}` },
              { value: 'review', label: `Review ${counts.review}` },
            ]}
          />
          <SearchField value={q} onChangeText={setQ} placeholder="Filter by name…" returnKeyType="done" />
          {shown.length === 0 ? (
            <Card>
              <Text variant="muted">{rows.length === 0 ? 'Nothing waiting for review.' : 'Nothing matches. Change the filter to see more.'}</Text>
            </Card>
          ) : (
            <View style={[styles.list, { borderColor: c.line }]}>
              {shown.map((r) => (
                <QueueRow key={r.id} row={r} onPress={() => setOpen(r)} />
              ))}
            </View>
          )}
          {(counts.draft >= LIMIT || counts.review >= LIMIT) && (
            <Text variant="muted" style={{ fontSize: 12 }}>
              Showing the {LIMIT} most recently changed per status.
            </Text>
          )}
        </View>
      )}
      <DetailSheet row={open} onClose={() => setOpen(null)} onMove={move} />
    </Screen>
  );
}

function QueueRow({ row, onPress }: { row: Row; onPress: () => void }) {
  const c = useTheme();
  const name = cap(row.name);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${TierName[row.tier]}, ${row.status}`}
      accessibilityHint="Shows details and status actions"
      style={({ pressed }) => [styles.row, { borderColor: c.line, backgroundColor: pressed ? c.soft : c.surface }]}>
      <ItemTile name={row.name} tier={row.tier} symbol={null} kind={row.kind} size="xs" />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={1} style={styles.name}>
          {name}
        </Text>
        <Text variant="mono" numberOfLines={1} style={{ fontSize: 11, lineHeight: 14 }}>
          {TierName[row.tier]} · {row.subkindLabel ?? kindLabel(row.kind)} · {fmtDate(row.updatedAt)}
        </Text>
      </View>
      <Tag label={row.status} tone={row.status === 'review' ? c.accent : undefined} />
    </Pressable>
  );
}

function DetailSheet({ row, onClose, onMove }: { row: Row | null; onClose: () => void; onMove: (row: Row, to: Status) => Promise<void> }) {
  const c = useTheme();
  return (
    <BottomSheet isPresented={row !== null} onDismiss={onClose} containerColor={c.surface}>
      <RNHostView matchContents={{ vertical: true }}>
        {row ? (
          <View>
            <DetailBody row={row} onClose={onClose} onMove={onMove} />
            <ToastHost inSheet />
          </View>
        ) : (
          <View />
        )}
      </RNHostView>
    </BottomSheet>
  );
}

function DetailBody({ row, onClose, onMove }: { row: Row; onClose: () => void; onMove: (row: Row, to: Status) => Promise<void> }) {
  const c = useTheme();
  const d = useFetch(() => adminGet<Detail>(`/api/admin/items/${encodeURIComponent(row.id)}`), [row.id]);
  const [busy, setBusy] = useState<Status | null>(null);
  const item = d.data?.item;
  const status = (item?.status ?? row.status) as Status;

  async function go(to: Status) {
    setBusy(to);
    await onMove({ ...row, status }, to);
    setBusy(null);
  }

  const flags: string[] = [];
  if (item?.isCanary) flags.push('canary');
  if (item?.isCombineExcluded) flags.push('excluded from Combine');
  const linksOut = d.data ? d.data.recipeLinks.length + d.data.itemLinks.length : 0;

  return (
    <View style={styles.sheet} accessibilityViewIsModal onAccessibilityEscape={onClose}>
      <Text variant="kicker" style={{ color: c.muted }}>
        {status === 'review' ? 'In review' : status === 'draft' ? 'Draft' : 'Live'}
      </Text>
      <View style={styles.head}>
        <ItemTile name={row.name} tier={row.tier} symbol={item?.symbol ?? null} kind={row.kind} size="sm" />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontFamily: Fonts.heavy, fontSize: 20, lineHeight: 24 }}>{cap(row.name)}</Text>
          <Text variant="mono" style={{ fontSize: 12 }}>
            {TierName[row.tier]} · {row.subkindLabel ?? kindLabel(row.kind)}
          </Text>
        </View>
      </View>
      {!d.data ? (
        d.loading ? (
          <ActivityIndicator color={c.ink} />
        ) : (
          <LoadState loading={false} error={d.error} retry={d.retry} />
        )
      ) : (
        <View style={{ gap: Spacing.two }}>
          {item?.fact ? <Text>{item.fact}</Text> : <Text variant="muted">No fact yet.</Text>}
          <Text variant="mono" style={{ fontSize: 12 }}>
            {[
              item?.firstAppeared ? `first appeared ${item.firstAppeared}` : null,
              `${d.data.recipes.length} ${d.data.recipes.length === 1 ? 'recipe' : 'recipes'}`,
              `${linksOut} links up`,
              `${d.data.incomingLinks.length} links down`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          {(item?.tags.length ?? 0) > 0 || flags.length > 0 ? (
            <Tags>
              {flags.map((t) => (
                <Tag key={t} label={t} tone={c.warn} />
              ))}
              {item?.tags.map((t) => <Tag key={t} label={t} />)}
            </Tags>
          ) : null}
          <Text variant="mono" style={{ fontSize: 11 }}>
            {item ? `${item.slug} · updated ${fmtWhen(item.updatedAt)}` : ''}
          </Text>
        </View>
      )}
      <View style={styles.actions}>
        {status !== 'live' && <Btn label={busy === 'live' ? 'Publishing…' : 'Publish'} primary disabled={busy !== null} onPress={() => go('live')} />}
        {status !== 'review' && (
          <Btn label={busy === 'review' ? 'Moving…' : 'Move to review'} disabled={busy !== null} onPress={() => go('review')} />
        )}
        {status !== 'draft' && (
          <Btn label={busy === 'draft' ? 'Moving…' : 'Move to draft'} disabled={busy !== null} onPress={() => go('draft')} />
        )}
        <Btn
          label="Edit"
          disabled={busy !== null}
          onPress={() => {
            // One native sheet at a time: close this, then open the editor (T-0605's screen).
            onClose();
            setTimeout(() => router.push({ pathname: '/admin/items/[id]', params: { id: row.id } }), SHEET_GAP_MS);
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { borderTopWidth: StyleSheet.hairlineWidth },
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: Spacing.three,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  name: { fontSize: 15, lineHeight: 19 },
  sheet: { gap: Spacing.three, padding: Spacing.five, paddingBottom: Spacing.six },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
});
