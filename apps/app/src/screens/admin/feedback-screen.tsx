import type * as Contract from '@made-of/contract';
import { useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, TextInput, View } from 'react-native';
import type { z } from 'zod';

import { Card } from '@/components/card';
import { Btn } from '@/components/feedback-sheet';
import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { Border, Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { adminGet, adminWrite } from '@/lib/admin';
import { toast } from '@/lib/toast';
import { useFetch } from '@/lib/use-fetch';
import { Chip, ChipGroup } from '@/screens/account/run-history-screen';
import { PageHead } from '@/screens/account/page-parts';

import { failText, FieldLabel, fmtWhen, FormSheet, Tag, Tags } from './queue-parts';

type Entry = z.infer<typeof Contract.AdminFeedbackEntry>;
type FeedbackStatus = z.infer<typeof Contract.AdminFeedbackStatus>;
type FeedbackType = Entry['type'];
type Patch = z.infer<(typeof Contract.AdminFeedbackPatch)['body']>;
type Patched = z.infer<(typeof Contract.AdminFeedbackPatch)['response']>;

/** The web's FeedbackAdmin labels and order. */
const TYPE_LABELS: Record<FeedbackType, string> = {
  suggest_item: 'Suggest item',
  suggest_recipe: 'Suggest recipe',
  report: 'Report',
  other: 'Other',
};
const TYPES = Object.keys(TYPE_LABELS) as FeedbackType[];
const STATUSES: FeedbackStatus[] = ['open', 'triaged', 'dismissed', 'resolved'];

const path = (id: string) => `/api/admin/feedback/${encodeURIComponent(id)}`;

/**
 * The web's /admin/feedback (FeedbackAdmin.tsx) for a phone (T-0604): the
 * open and total counts, Status and Type filters (open by default, as the
 * web), one row per entry. Tap a row for the whole entry in a sheet:
 * change its status, write an admin note, or delete it after a native
 * confirm. Same routes as the web.
 */
export function FeedbackScreen() {
  const c = useTheme();
  const f = useFetch(() => adminGet<z.infer<(typeof Contract.AdminFeedbackList)['response']>>('/api/admin/feedback'), []);
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [seen, setSeen] = useState<typeof f.data>(null);
  const [status, setStatus] = useState<FeedbackStatus | 'all'>('open');
  const [type, setType] = useState<FeedbackType | 'all'>('all');
  const [openId, setOpenId] = useState<string | null>(null);

  if (f.data !== seen) {
    setSeen(f.data);
    setRows(f.data?.entries ?? null);
  }

  const visible = useMemo(
    () => (rows ?? []).filter((r) => (status === 'all' || r.status === status) && (type === 'all' || r.type === type)),
    [rows, status, type],
  );
  const openCount = (rows ?? []).filter((r) => r.status === 'open').length;
  const current = rows?.find((r) => r.id === openId) ?? null;

  async function patch(id: string, body: Patch): Promise<boolean> {
    try {
      const res = await adminWrite<Patched>('PATCH', path(id), body);
      setRows((rs) => (rs ?? []).map((r) => (r.id === id ? res.entry : r)));
      return true;
    } catch (e) {
      toast.error(failText('Update failed', e));
      return false;
    }
  }

  function remove(id: string) {
    Alert.alert('Delete this feedback row?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await adminWrite<{ ok: true }>('DELETE', path(id));
            setOpenId(null);
            setRows((rs) => (rs ?? []).filter((r) => r.id !== id));
          } catch (e) {
            toast.error(failText('Delete failed', e));
          }
        },
      },
    ]);
  }

  return (
    <Screen onRefresh={f.retry} refreshing={f.refreshing}>
      <PageHead
        kicker="Admin · Feedback"
        title="Feedback"
        intro="User-submitted feedback — item and recipe suggestions, broken-recipe reports, and general notes. Flip to triaged once reviewed, resolved when acted on, or dismissed for noise."
      />
      {!rows ? (
        <LoadState loading={f.loading} error={f.error} retry={f.retry} />
      ) : (
        <View style={{ gap: Spacing.three }}>
          <Text variant="mono" style={{ fontSize: 12 }}>
            {openCount} open · {rows.length} total
          </Text>
          <ChipGroup label="Status">
            <Chip label="All" active={status === 'all'} onPress={() => setStatus('all')} />
            {STATUSES.map((s) => (
              <Chip key={s} label={s} active={status === s} onPress={() => setStatus(s)} />
            ))}
          </ChipGroup>
          <ChipGroup label="Type">
            <Chip label="All" active={type === 'all'} onPress={() => setType('all')} />
            {TYPES.map((t) => (
              <Chip key={t} label={TYPE_LABELS[t]} active={type === t} onPress={() => setType(t)} />
            ))}
          </ChipGroup>
          {visible.length === 0 ? (
            <Card>
              <Text variant="muted">Nothing here. Change filters to see more.</Text>
            </Card>
          ) : (
            <View style={[styles.list, { borderColor: c.line }]}>
              {visible.map((r) => (
                <Pressable
                  key={r.id}
                  onPress={() => setOpenId(r.id)}
                  accessibilityRole="button"
                  accessibilityLabel={`${TYPE_LABELS[r.type]}, ${r.status}: ${summary(r)}`}
                  style={({ pressed }) => [styles.row, { borderColor: c.line, backgroundColor: pressed ? c.soft : c.surface }]}>
                  <Meta row={r} />
                  <Text numberOfLines={2} style={{ fontSize: 14, lineHeight: 19 }}>
                    {summary(r) || '—'}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
        </View>
      )}
      <FormSheet open={current !== null} title="Feedback" onDismiss={() => setOpenId(null)}>
        {current && <EntryDetail key={current.id} row={current} onPatch={(b) => patch(current.id, b)} onDelete={() => remove(current.id)} />}
      </FormSheet>
    </Screen>
  );
}

function typeTone(t: FeedbackType, c: ReturnType<typeof useTheme>): string {
  return { suggest_item: c.good, suggest_recipe: c.accent, report: c.bad, other: c.muted }[t];
}
function statusTone(s: FeedbackStatus, c: ReturnType<typeof useTheme>): string {
  return { open: c.ink, triaged: c.accent, dismissed: c.muted, resolved: c.good }[s];
}

/** Type and status tags, then when and who (the user id's first 8, or anon), as the web's row head. */
function Meta({ row }: { row: Entry }) {
  const c = useTheme();
  return (
    <Tags>
      <Tag label={TYPE_LABELS[row.type]} tone={typeTone(row.type, c)} filled />
      <Tag label={row.status} tone={statusTone(row.status, c)} />
      <Text variant="mono" style={{ fontSize: 11, lineHeight: 14 }}>
        {fmtWhen(row.createdAt)}
        {row.userId ? ` · ${row.userId.slice(0, 8)}` : ' · anon'}
      </Text>
    </Tags>
  );
}

function str(p: Record<string, unknown>, key: string): string {
  return typeof p[key] === 'string' ? (p[key] as string) : '';
}
function list(p: Record<string, unknown>, key: string): string[] | null {
  return Array.isArray(p[key]) ? (p[key] as unknown[]).filter((x): x is string => typeof x === 'string') : null;
}

/** One line for the list row. */
function summary(row: Entry): string {
  const p = row.payload;
  if (row.type === 'suggest_item') return [str(p, 'name'), str(p, 'context')].filter(Boolean).join(' — ');
  if (row.type === 'suggest_recipe') {
    const inputs = list(p, 'inputs') ?? [];
    return `${inputs.join(' + ') || '—'} = ${str(p, 'output') || '?'}`;
  }
  if (row.type === 'report') return [list(p, 'recipeInputs')?.join(' '), str(p, 'note')].filter(Boolean).join(' — ');
  return str(p, 'note');
}

/** The web's PayloadView, field for field. */
function PayloadView({ row }: { row: Entry }) {
  const p = row.payload;
  const muted = { fontSize: 14, lineHeight: 20 } as const;
  if (row.type === 'suggest_item') {
    return (
      <View style={{ gap: 2 }}>
        <Text style={{ fontFamily: Fonts.bold }}>{str(p, 'name')}</Text>
        {str(p, 'context') ? <Text variant="muted" style={muted}>{str(p, 'context')}</Text> : null}
      </View>
    );
  }
  if (row.type === 'suggest_recipe') {
    const inputs = list(p, 'inputs') ?? [];
    return (
      <View style={{ gap: 2 }}>
        <Text style={{ fontFamily: Fonts.mono, fontSize: 14 }}>
          {inputs.join(' + ') || '—'} = {str(p, 'output') || '?'}
        </Text>
        {str(p, 'note') ? <Text variant="muted" style={muted}>{str(p, 'note')}</Text> : null}
      </View>
    );
  }
  if (row.type === 'report') {
    const inputs = list(p, 'recipeInputs');
    const ids = [
      str(p, 'category') ? `[${str(p, 'category')}]` : null,
      str(p, 'recipeId') ? `recipeId: ${str(p, 'recipeId')}` : null,
      str(p, 'itemId') ? `itemId: ${str(p, 'itemId')}` : null,
    ].filter(Boolean);
    return (
      <View style={{ gap: 4 }}>
        {inputs ? <Text style={{ fontFamily: Fonts.mono, fontSize: 13 }}>{inputs.join(' ')}</Text> : null}
        {str(p, 'note') ? <Text>{str(p, 'note')}</Text> : null}
        {ids.length > 0 ? (
          <Text variant="mono" selectable style={{ fontSize: 11 }}>
            {ids.join(' ')}
          </Text>
        ) : null}
      </View>
    );
  }
  return <Text>{str(p, 'note')}</Text>;
}

function EntryDetail({ row, onPatch, onDelete }: { row: Entry; onPatch: (b: Patch) => Promise<boolean>; onDelete: () => void }) {
  const c = useTheme();
  const [note, setNote] = useState(row.adminNote ?? '');
  const [busy, setBusy] = useState(false);
  const dirty = note !== (row.adminNote ?? '');

  async function save(body: Patch) {
    setBusy(true);
    // The server trims the note (and stores an empty one as none).
    if ((await onPatch(body)) && body.adminNote !== undefined) setNote(note.trim());
    setBusy(false);
  }

  return (
    <>
      <Meta row={row} />
      <PayloadView row={row} />
      {row.url ? (
        <Text variant="mono" selectable numberOfLines={2} style={{ fontSize: 11 }}>
          {row.url}
        </Text>
      ) : null}
      <View style={{ marginTop: Spacing.one }}>
        <ChipGroup label="Status">
          {STATUSES.map((s) => (
            <Chip key={s} label={s} active={row.status === s} onPress={() => !busy && s !== row.status && void save({ status: s })} />
          ))}
        </ChipGroup>
      </View>
      <View style={{ gap: 6 }}>
        <FieldLabel>Admin note</FieldLabel>
        <TextInput
          value={note}
          onChangeText={setNote}
          placeholder="Admin note (optional)…"
          placeholderTextColor={c.muted}
          accessibilityLabel="Admin note"
          multiline
          numberOfLines={3}
          textAlignVertical="top"
          style={[styles.input, { borderColor: c.ink, backgroundColor: c.surface, color: c.ink }]}
        />
        {dirty && (
          <View style={styles.actions}>
            <Btn label={busy ? 'Saving…' : 'Save note'} primary disabled={busy} onPress={() => void save({ adminNote: note })} />
            <Btn label="Cancel" disabled={busy} onPress={() => setNote(row.adminNote ?? '')} />
          </View>
        )}
      </View>
      <View style={[styles.actions, { marginTop: Spacing.two }]}>
        <Btn label="Delete" tone="bad" disabled={busy} onPress={onDelete} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  list: { borderTopWidth: StyleSheet.hairlineWidth },
  row: { gap: 6, paddingHorizontal: Spacing.three, paddingVertical: 10, minHeight: 56, borderBottomWidth: StyleSheet.hairlineWidth },
  input: {
    borderWidth: Border.width,
    borderRadius: 3,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    fontFamily: Fonts.body,
    minHeight: 86,
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
});
