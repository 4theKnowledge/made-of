import { router, Stack, type Href } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Card } from '@/components/card';
import { Btn } from '@/components/feedback-sheet';
import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { Segmented } from '@/components/segmented';
import { Text } from '@/components/text';
import { Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { adminGet } from '@/lib/admin';
import { haptic } from '@/lib/haptics';
import { useFetch } from '@/lib/use-fetch';
import { PageHead } from '@/screens/account/page-parts';

import {
  batchPath,
  DECIDABLE,
  HeaderText,
  KbGroup,
  KbRow,
  kbStyles,
  Lead,
  proposalHref,
  SelectMark,
  statusTone,
  useDecide,
  useRefetchOnFocus,
  type BatchRes,
  type Proposal,
} from './kb-parts';
import { fmtWhen } from './queue-parts';

/**
 * One batch of KB proposals on the phone (T-0740; native in T-0759): one
 * row per proposal under a To decide / Done / All switch. Tap a row for
 * the whole proposal; swipe right to approve, left to reject. Select in
 * the header picks several, as Mail, and a toolbar acts on them.
 */

const FILTERS = [
  { value: 'todo', label: 'To decide', has: (s: string) => DECIDABLE.has(s) },
  { value: 'done', label: 'Done', has: (s: string) => !DECIDABLE.has(s) },
  { value: 'all', label: 'All', has: () => true },
] as const;
type FilterKey = (typeof FILTERS)[number]['value'];

export function KbBatchScreen({ id }: { id: string }) {
  const c = useTheme();
  const f = useFetch(() => adminGet<BatchRes>(batchPath(id)), [id]);
  useRefetchOnFocus(f.retry);
  const data = f.data;
  const proposals = useMemo(() => data?.proposals ?? [], [data]);

  const [filterKey, setFilter] = useState<FilterKey | null>(null);
  const counts = useMemo(
    () => Object.fromEntries(FILTERS.map((x) => [x.value, proposals.filter((p) => x.has(p.status)).length])) as Record<FilterKey, number>,
    [proposals],
  );
  // Unchosen, or the chosen one emptied: what's still to decide, if anything is.
  const filter: FilterKey = filterKey && (filterKey === 'all' || counts[filterKey] > 0) ? filterKey : counts.todo > 0 ? 'todo' : 'all';
  const shown = useMemo(() => proposals.filter((p) => FILTERS.find((x) => x.value === filter)!.has(p.status)), [proposals, filter]);

  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const pickedList = proposals.filter((p) => picked.has(p.id) && DECIDABLE.has(p.status));
  const approvable = pickedList.filter((p) => p.status === 'open');
  const shownDecidable = shown.filter((p) => DECIDABLE.has(p.status));
  const allPicked = shownDecidable.length > 0 && shownDecidable.every((p) => picked.has(p.id));

  const decide = useDecide(id, {
    onChanged: f.retry,
    onDecided: (ids) =>
      setPicked((s) => {
        const n = new Set(s);
        for (const x of ids) n.delete(x);
        return n;
      }),
  });

  // Nothing left to decide: leave select mode.
  if (selecting && data && counts.todo === 0) setSelecting(false);

  const toggle = (pid: string) => {
    haptic('pick');
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(pid)) n.delete(pid);
      else n.add(pid);
      return n;
    });
  };

  return (
    <Screen
      onRefresh={f.retry}
      refreshing={f.refreshing}
      footer={
        selecting ? (
          <View style={[styles.toolbar, { borderTopColor: c.line, backgroundColor: c.surface }]}>
            <Btn label={`Reject (${pickedList.length})`} tone="bad" disabled={decide.busy || pickedList.length === 0} onPress={() => decide.reject(pickedList)} />
            <Btn
              label={decide.busy ? 'Working…' : `Approve (${approvable.length})`}
              primary
              disabled={decide.busy || approvable.length === 0}
              onPress={() => decide.approve(approvable)}
            />
          </View>
        ) : null
      }>
      <Stack.Screen
        options={{
          headerRight:
            data && counts.todo > 0
              ? () => (
                  <HeaderText
                    label={selecting ? 'Done' : 'Select'}
                    onPress={() => {
                      setSelecting((v) => !v);
                      setPicked(new Set());
                    }}
                  />
                )
              : undefined,
        }}
      />
      {!data ? (
        <LoadState loading={f.loading} error={f.error} retry={f.retry} />
      ) : (
        <>
          <PageHead
            kicker={`Proposals${data.batch.taskId ? ` · ${data.batch.taskId}` : ''}`}
            title={data.batch.title}
            intro={data.batch.summary ?? `Filed by ${data.batch.client}, ${fmtWhen(data.batch.createdAt)}.`}
          />
          <View style={{ gap: Spacing.two }}>
            <Segmented
              label="Show"
              options={FILTERS.map((x) => ({ value: x.value, label: `${x.label} ${counts[x.value]}` }))}
              value={filter}
              onChange={(v) => {
                haptic('pick');
                setFilter(v);
              }}
            />
            {selecting ? (
              <Pressable
                onPress={() => setPicked(allPicked ? new Set() : new Set(shownDecidable.map((p) => p.id)))}
                accessibilityRole="button"
                hitSlop={8}
                style={{ alignSelf: 'flex-start' }}>
                <Text style={{ color: c.accent, fontFamily: Fonts.bold }}>{allPicked ? 'Deselect all' : `Select all ${shownDecidable.length}`}</Text>
              </Pressable>
            ) : counts.todo > 0 ? (
              <Text variant="muted" style={kbStyles.small}>
                Swipe right to approve, left to reject. Tap for the whole proposal.
              </Text>
            ) : null}
          </View>
          {shown.length === 0 ? (
            <Card>
              <Text variant="muted">Nothing here.</Text>
            </Card>
          ) : (
            <KbGroup>
              {shown.map((p, i) => (
                <ProposalRow
                  key={p.id}
                  p={p}
                  first={i === 0}
                  selecting={selecting}
                  picked={picked.has(p.id)}
                  onPress={() => (selecting ? DECIDABLE.has(p.status) && toggle(p.id) : router.push(proposalHref(id, p.id) as Href))}
                  onApprove={() => decide.approve([p])}
                  onReject={() => decide.reject([p])}
                />
              ))}
            </KbGroup>
          )}
        </>
      )}
      {decide.sheets}
    </Screen>
  );
}

function ProposalRow({
  p,
  first,
  selecting,
  picked,
  onPress,
  onApprove,
  onReject,
}: {
  p: Proposal;
  first: boolean;
  selecting: boolean;
  picked: boolean;
  onPress: () => void;
  onApprove: () => void;
  onReject: () => void;
}) {
  const c = useTheme();
  const decidable = DECIDABLE.has(p.status);
  const plays = p.playClass !== 'N';
  const meta = [`#${p.seq}`, p.op, p.status === 'open' ? null : p.status, plays ? 'changes play' : null].filter(Boolean);
  return (
    <KbRow
      first={first}
      onPress={onPress}
      chevron={!selecting}
      dim={p.status === 'withdrawn' || (selecting && !decidable)}
      label={`${p.view.title}. ${meta.join(', ')}`}
      left={!selecting && p.status === 'open' ? { label: 'Approve', color: c.good, run: onApprove } : null}
      right={!selecting && decidable ? { label: 'Reject', color: c.bad, run: onReject } : null}>
      {selecting ? <SelectMark on={picked} disabled={!decidable} /> : null}
      <Lead view={p.view} op={p.op} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={2} style={kbStyles.rowTitle}>
          {p.view.title}
        </Text>
        <Text variant="mono" numberOfLines={1} style={[kbStyles.rowMeta, { color: p.status === 'open' ? (plays ? c.warn : c.muted) : statusTone(p.status, c) }]}>
          {meta.join(' · ')}
        </Text>
      </View>
    </KbRow>
  );
}

const styles = StyleSheet.create({
  toolbar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: Spacing.three,
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.three,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
