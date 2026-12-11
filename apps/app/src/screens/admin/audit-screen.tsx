import type * as Contract from '@made-of/contract';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { z } from 'zod';

import { Card } from '@/components/card';
import { Btn } from '@/components/feedback-sheet';
import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { adminGet } from '@/lib/admin';
import { toast } from '@/lib/toast';
import { useFetch } from '@/lib/use-fetch';
import { PageHead } from '@/screens/account/page-parts';

import { failText, fmtWhen, Tag, Tags } from './queue-parts';

type Page = z.infer<(typeof Contract.AdminAuditList)['response']>;
type Entry = Page['entries'][number];

const PAGE = 50;
const url = (before: number | null) => `/api/admin/audit?limit=${PAGE}${before === null ? '' : `&before=${before}`}`;

/**
 * The audit log (runbook Phase 4b step 3, T-0603): every admin write from
 * the website and the app, newest first, as the web's /admin/audit. Fifty at
 * a time with Load more; pull to refresh starts again from the newest.
 * Nothing is kept on the device.
 */
export function AuditScreen() {
  const c = useTheme();
  const f = useFetch(() => adminGet<Page>(url(null)), []);
  const [more, setMore] = useState<{ from: Page; entries: Entry[]; next: number | null } | null>(null);
  const [busy, setBusy] = useState(false);

  // Older pages hang off the first page they were loaded under; a refresh drops them.
  const extra = more && more.from === f.data ? more : null;
  const entries = f.data ? [...f.data.entries, ...(extra?.entries ?? [])] : null;
  const next = extra ? extra.next : (f.data?.nextBefore ?? null);

  async function loadMore() {
    if (next === null || !f.data) return;
    setBusy(true);
    try {
      const page = await adminGet<Page>(url(next));
      setMore({ from: f.data, entries: [...(extra?.entries ?? []), ...page.entries], next: page.nextBefore });
    } catch (e) {
      toast.error(failText('Couldn’t load more', e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen onRefresh={f.retry} refreshing={f.refreshing}>
      <PageHead
        kicker="Admin · Audit log"
        title="Audit log"
        intro="Every admin change, from the website and the app: who, what and when, and the status it ended with. Request bodies are never kept. A 403 on an app change means it was refused for a stale Face ID or passcode check."
      />
      {!entries ? (
        <LoadState loading={f.loading} error={f.error} retry={f.retry} />
      ) : entries.length === 0 ? (
        <Card>
          <Text variant="muted">No admin changes yet.</Text>
        </Card>
      ) : (
        <View style={{ gap: Spacing.three }}>
          <View style={[styles.list, { borderColor: c.line }]}>
            {entries.map((e) => (
              <Row key={e.id} entry={e} />
            ))}
          </View>
          {next !== null && (
            <View style={{ alignSelf: 'flex-start' }}>
              <Btn label={busy ? 'Loading…' : 'Load more'} onPress={loadMore} disabled={busy} />
            </View>
          )}
        </View>
      )}
    </Screen>
  );
}

function Row({ entry: e }: { entry: Entry }) {
  const c = useTheme();
  const who = e.userName || e.userEmail || 'Deleted account';
  const status = e.status === null ? '…' : String(e.status);
  const tone = e.status === null ? c.muted : e.status < 400 ? c.good : c.bad;
  return (
    <View
      accessible
      accessibilityLabel={`${e.method} ${e.path}, status ${status}, by ${who}, ${fmtWhen(e.createdAt)}`}
      style={[styles.row, { borderColor: c.line, backgroundColor: c.surface }]}>
      <Tags>
        <Tag label={e.method} filled />
        <Tag label={status} tone={tone} />
        <Text variant="mono" style={{ fontSize: 11, lineHeight: 14 }}>
          {fmtWhen(e.createdAt)}
        </Text>
      </Tags>
      <Text variant="mono" style={{ fontSize: 13, lineHeight: 18 }}>
        {e.path}
      </Text>
      <Text variant="muted" style={{ fontSize: 13 }} numberOfLines={1}>
        {who}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { borderTopWidth: StyleSheet.hairlineWidth },
  row: { gap: 6, paddingHorizontal: Spacing.three, paddingVertical: 10, minHeight: 56, borderBottomWidth: StyleSheet.hairlineWidth },
});
