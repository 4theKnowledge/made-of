import { router, Stack, type Href } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Btn } from '@/components/feedback-sheet';
import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { adminGet } from '@/lib/admin';
import { useFetch } from '@/lib/use-fetch';

import { batchPath, DECIDABLE, proposalHref, ProposalBody, useDecide, type BatchRes } from './kb-parts';

/**
 * One KB proposal, pushed from its batch (T-0759): everything about it,
 * with Approve and Reject at the bottom. A decision moves on to the next
 * proposal still to decide, so a batch reviews one after another; with
 * none left it goes back to the batch.
 */
export function KbProposalScreen({ batchId, id }: { batchId: string; id: string }) {
  const c = useTheme();
  const f = useFetch(() => adminGet<BatchRes>(batchPath(batchId)), [batchId]);
  const data = f.data;
  const index = data ? data.proposals.findIndex((p) => p.id === id) : -1;
  const p = index >= 0 ? data!.proposals[index] : null;

  const decide = useDecide(batchId, {
    onChanged: () => {},
    onDecided: (ids) => {
      if (!data) return;
      // The next one to decide after this, wrapping to the start.
      const rest = [...data.proposals.slice(index + 1), ...data.proposals.slice(0, index)];
      const next = rest.find((x) => DECIDABLE.has(x.status) && !ids.includes(x.id));
      if (next) router.replace(proposalHref(batchId, next.id) as Href);
      else router.back();
    },
  });

  const left = data ? data.proposals.filter((x) => DECIDABLE.has(x.status)).length : 0;
  const decidable = p ? DECIDABLE.has(p.status) : false;

  return (
    <Screen
      onRefresh={f.retry}
      refreshing={f.refreshing}
      footer={
        p && decidable ? (
          <View style={[styles.toolbar, { borderTopColor: c.line, backgroundColor: c.surface }]}>
            <Btn label="Reject" tone="bad" disabled={decide.busy} onPress={() => decide.reject([p])} />
            {p.status === 'open' ? (
              <Btn label={decide.busy ? 'Working…' : 'Approve'} primary disabled={decide.busy} onPress={() => decide.approve([p])} />
            ) : null}
          </View>
        ) : null
      }>
      <Stack.Screen options={{ title: p ? `#${p.seq}` : '' }} />
      {!data ? (
        <LoadState loading={f.loading} error={f.error} retry={f.retry} />
      ) : !p ? (
        <Text variant="muted">This proposal isn’t in the batch any more.</Text>
      ) : (
        <>
          <View style={{ gap: 6 }}>
            <Text variant="kicker">
              {data.batch.title}
              {decidable && left > 0 ? ` · ${left} to decide` : ''}
            </Text>
            <Text variant="title" accessibilityRole="header">
              {p.view.title}
            </Text>
          </View>
          <ProposalBody p={p} data={data} />
        </>
      )}
      {decide.sheets}
    </Screen>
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
