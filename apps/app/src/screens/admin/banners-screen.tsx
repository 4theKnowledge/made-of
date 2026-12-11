import type * as Contract from '@made-of/contract';
import { useState } from 'react';
import { Alert, StyleSheet, Switch, TextInput, View } from 'react-native';
import type { z } from 'zod';

import { Card } from '@/components/card';
import { Btn } from '@/components/feedback-sheet';
import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { Segmented } from '@/components/segmented';
import { refreshBanner } from '@/components/site-banner';
import { Text } from '@/components/text';
import { Border, Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { adminGet, adminWrite } from '@/lib/admin';
import { toast } from '@/lib/toast';
import { useFetch } from '@/lib/use-fetch';
import { Chip, ChipGroup } from '@/screens/account/run-history-screen';
import { PageHead } from '@/screens/account/page-parts';

import { failText, FieldLabel, fmtWhen, FormSheet, Tag, Tags } from './queue-parts';

type Banner = z.infer<typeof Contract.AdminBanner>;
type Severity = z.infer<typeof Contract.AdminBannerSeverity>;
type Audience = z.infer<typeof Contract.AdminBannerAudience>;
type CreateBody = z.infer<(typeof Contract.AdminBannerCreate)['body']>;
type PatchBody = z.infer<(typeof Contract.AdminBannerPatch)['body']>;
type Written = z.infer<(typeof Contract.AdminBannerPatch)['response']>;

/** The web's BannersAdmin labels and order. */
const SEVERITY_LABELS: Record<Severity, string> = { info: 'Info', warn: 'Warn', critical: 'Critical' };
const AUDIENCE_LABELS: Record<Audience, string> = {
  everyone: 'Everyone',
  signed_in: 'Signed-in users',
  signed_out: 'Signed-out visitors',
  admins_only: 'Admins only',
};
const SEVERITIES = Object.keys(SEVERITY_LABELS) as Severity[];
const AUDIENCES = Object.keys(AUDIENCE_LABELS) as Audience[];

const path = (id: string) => `/api/admin/banners/${encodeURIComponent(id)}`;

/** Editing: a banner, or `'new'` for the create form. */
type Editing = Banner | 'new' | null;

/**
 * The web's /admin/banners (BannersAdmin.tsx) for a phone (T-0604): the
 * same intro, "+ New banner", then every banner newest first with Publish
 * or Unpublish, Edit and Delete (after a native confirm). The form opens in
 * a page sheet. Publishing archives whichever banner was live, as the
 * server does; the app's own banner strip refreshes after each change.
 */
export function BannersScreen() {
  const c = useTheme();
  const f = useFetch(() => adminGet<z.infer<(typeof Contract.AdminBannersList)['response']>>('/api/admin/banners'), []);
  const [rows, setRows] = useState<Banner[] | null>(null);
  const [seen, setSeen] = useState<typeof f.data>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [busy, setBusy] = useState<string | null>(null);

  if (f.data !== seen) {
    setSeen(f.data);
    setRows(f.data?.banners ?? null);
  }

  function refresh() {
    f.retry();
    void refreshBanner();
  }

  async function create(body: CreateBody): Promise<boolean> {
    try {
      const res = await adminWrite<Written>('POST', '/api/admin/banners', body);
      setRows((rs) => [res.banner, ...(rs ?? [])]);
      return true;
    } catch (e) {
      toast.error(failText('Create failed', e));
      return false;
    }
  }

  async function patch(id: string, body: PatchBody): Promise<boolean> {
    setBusy(id);
    try {
      const res = await adminWrite<Written>('PATCH', path(id), body);
      setRows((rs) =>
        (rs ?? []).map((r) => {
          if (r.id === id) return res.banner;
          // Going live archives the banner that was live (the server's rule).
          if (res.banner.status === 'live' && r.status === 'live') return { ...r, status: 'archived' as const };
          return r;
        }),
      );
      if ('status' in body) void refreshBanner();
      return true;
    } catch (e) {
      toast.error(failText('Update failed', e));
      return false;
    } finally {
      setBusy(null);
    }
  }

  function remove(row: Banner) {
    Alert.alert('Delete this banner?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          setBusy(row.id);
          try {
            await adminWrite<{ ok: true }>('DELETE', path(row.id));
            setRows((rs) => (rs ?? []).filter((r) => r.id !== row.id));
            if (row.status === 'live') void refreshBanner();
          } catch (e) {
            toast.error(failText('Delete failed', e));
          } finally {
            setBusy(null);
          }
        },
      },
    ]);
  }

  return (
    <Screen onRefresh={refresh} refreshing={f.refreshing}>
      <PageHead
        kicker="Admin · Banners"
        title="Site banners"
        intro="App-wide notices shown above the page. Many can be drafted; only one banner is live at a time. Publishing a draft automatically archives whichever banner was live before."
      />
      {!rows ? (
        <LoadState loading={f.loading} error={f.error} retry={f.retry} />
      ) : (
        <View style={{ gap: Spacing.three }}>
          <View style={{ alignSelf: 'flex-start' }}>
            <Btn label="+ New banner" onPress={() => setEditing('new')} />
          </View>
          {rows.length === 0 ? (
            <Card>
              <Text variant="muted">No banners yet. Create one to get started.</Text>
            </Card>
          ) : (
            <View style={[styles.list, { borderColor: c.line }]}>
              {rows.map((r) => (
                <BannerRow
                  key={r.id}
                  row={r}
                  busy={busy === r.id}
                  onPublish={() => void patch(r.id, { status: 'live' })}
                  onUnpublish={() => void patch(r.id, { status: 'archived' })}
                  onEdit={() => setEditing(r)}
                  onDelete={() => remove(r)}
                />
              ))}
            </View>
          )}
        </View>
      )}
      <FormSheet open={editing !== null} title={editing === 'new' ? 'New banner' : 'Edit banner'} onDismiss={() => setEditing(null)}>
        {editing !== null && (
          <BannerForm
            key={editing === 'new' ? 'new' : editing.id}
            row={editing === 'new' ? null : editing}
            onCancel={() => setEditing(null)}
            onSubmit={async (body) => {
              const ok = editing === 'new' ? await create(body) : await patch(editing.id, body);
              if (ok) {
                setEditing(null);
                if (editing !== 'new' && editing.status === 'live') void refreshBanner();
              }
            }}
          />
        )}
      </FormSheet>
    </Screen>
  );
}

function severityTone(s: Severity, c: ReturnType<typeof useTheme>): string {
  return { info: c.accent, warn: c.warn, critical: c.bad }[s];
}

function BannerRow({
  row,
  busy,
  onPublish,
  onUnpublish,
  onEdit,
  onDelete,
}: {
  row: Banner;
  busy: boolean;
  onPublish: () => void;
  onUnpublish: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const c = useTheme();
  const isLive = row.status === 'live';
  const when = [
    row.publishedAt ? `published ${fmtWhen(row.publishedAt)}` : null,
    row.startsAt ? `starts ${fmtWhen(row.startsAt)}` : null,
    row.endsAt ? `ends ${fmtWhen(row.endsAt)}` : null,
  ].filter(Boolean);
  return (
    <View style={[styles.row, { borderColor: c.line, backgroundColor: c.surface }]}>
      <Tags>
        <Tag label={SEVERITY_LABELS[row.severity]} tone={severityTone(row.severity, c)} filled />
        <Tag label={row.status} tone={isLive ? c.ink : undefined} />
        <Tag label={AUDIENCE_LABELS[row.audience]} />
        {!row.dismissible && <Tag label="Not dismissible" />}
      </Tags>
      <Text style={{ fontSize: 15, lineHeight: 21 }}>{row.body}</Text>
      {when.length > 0 && (
        <Text variant="mono" style={{ fontSize: 11, lineHeight: 15 }}>
          {when.join(' · ')}
        </Text>
      )}
      <View style={styles.actions}>
        {isLive ? (
          <Btn label={busy ? '…' : 'Unpublish'} disabled={busy} onPress={onUnpublish} />
        ) : (
          <Btn label={busy ? '…' : 'Publish'} primary disabled={busy} onPress={onPublish} />
        )}
        <Btn label="Edit" disabled={busy} onPress={onEdit} />
        <Btn label="Delete" tone="bad" disabled={busy} onPress={onDelete} />
      </View>
    </View>
  );
}

/** "2026-12-11 14:30" (or a bare date, at midnight) in the device's zone → ISO; "" → null; junk → undefined. */
function parseLocal(s: string): string | null | undefined {
  const t = s.trim();
  if (!t) return null;
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(t);
  if (!m) return undefined;
  const [y, mo, d, h, mi] = [m[1], m[2], m[3], m[4] ?? '0', m[5] ?? '0'].map(Number);
  const date = new Date(y, mo - 1, d, h, mi);
  if (Number.isNaN(date.getTime()) || date.getMonth() !== mo - 1 || date.getDate() !== d || h > 23) return undefined;
  return date.toISOString();
}

/** ISO → "2026-12-11 14:30" in the device's zone (the web's datetime-local value). */
function toLocal(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** The web's AddBannerForm and EditBannerForm in one: text, severity, audience, dismissible, window. */
function BannerForm({ row, onCancel, onSubmit }: { row: Banner | null; onCancel: () => void; onSubmit: (body: CreateBody) => Promise<void> }) {
  const c = useTheme();
  const [body, setBody] = useState(row?.body ?? '');
  const [severity, setSeverity] = useState<Severity>(row?.severity ?? 'info');
  const [audience, setAudience] = useState<Audience>(row?.audience ?? 'everyone');
  const [dismissible, setDismissible] = useState(row?.dismissible ?? true);
  const [startsAt, setStartsAt] = useState(toLocal(row?.startsAt ?? null));
  const [endsAt, setEndsAt] = useState(toLocal(row?.endsAt ?? null));
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);

  const starts = parseLocal(startsAt);
  const ends = parseLocal(endsAt);
  const valid = body.trim() !== '' && starts !== undefined && ends !== undefined;
  const input = [styles.input, { borderColor: c.ink, backgroundColor: c.surface, color: c.ink }];

  async function submit() {
    setTried(true);
    if (!valid) return;
    setBusy(true);
    await onSubmit({ body: body.trim(), severity, audience, dismissible, startsAt: starts ?? null, endsAt: ends ?? null });
    setBusy(false);
  }

  const dateField = (label: string, value: string, set: (v: string) => void, parsed: string | null | undefined) => (
    <View style={{ gap: 4 }}>
      <FieldLabel>{label}</FieldLabel>
      <TextInput
        value={value}
        onChangeText={set}
        placeholder="YYYY-MM-DD HH:MM"
        placeholderTextColor={c.muted}
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="numbers-and-punctuation"
        style={input}
      />
      {tried && parsed === undefined ? (
        <Text style={{ color: c.bad, fontSize: 12 }}>Use YYYY-MM-DD HH:MM, or leave it empty.</Text>
      ) : (
        <Text variant="muted" style={{ fontSize: 11, lineHeight: 15 }}>
          Optional. Your time zone.
        </Text>
      )}
    </View>
  );

  return (
    <>
      <View style={{ gap: 4 }}>
        <FieldLabel>Banner text</FieldLabel>
        <TextInput
          value={body}
          onChangeText={setBody}
          placeholder="Banner text"
          placeholderTextColor={c.muted}
          accessibilityLabel="Banner text"
          multiline
          numberOfLines={3}
          textAlignVertical="top"
          autoFocus={!row}
          style={[input, { minHeight: 86 }]}
        />
        {tried && !body.trim() ? <Text style={{ color: c.bad, fontSize: 12 }}>Write the banner text.</Text> : null}
      </View>
      <View style={{ gap: 6 }}>
        <FieldLabel>Severity</FieldLabel>
        <Segmented label="Severity" value={severity} onChange={setSeverity} options={SEVERITIES.map((s) => ({ value: s, label: SEVERITY_LABELS[s] }))} />
      </View>
      <View>
        <ChipGroup label="Audience">
          {AUDIENCES.map((a) => (
            <Chip key={a} label={AUDIENCE_LABELS[a]} active={audience === a} onPress={() => setAudience(a)} />
          ))}
        </ChipGroup>
      </View>
      <View style={styles.switchRow}>
        <Text style={{ flex: 1 }}>Dismissible</Text>
        <Switch value={dismissible} onValueChange={setDismissible} accessibilityLabel="Dismissible" />
      </View>
      {dateField('Starts at', startsAt, setStartsAt, starts)}
      {dateField('Ends at', endsAt, setEndsAt, ends)}
      <View style={[styles.actions, { justifyContent: 'flex-end' }]}>
        <Btn label="Cancel" disabled={busy} onPress={onCancel} />
        <Btn label={busy ? '…' : row ? 'Save' : 'Create draft'} primary disabled={busy} onPress={() => void submit()} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  list: { borderTopWidth: StyleSheet.hairlineWidth },
  row: { gap: 8, paddingHorizontal: Spacing.three, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  input: { borderWidth: Border.width, borderRadius: 3, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, fontFamily: Fonts.body },
  switchRow: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
});
