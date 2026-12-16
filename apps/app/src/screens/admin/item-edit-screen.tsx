import type * as Contract from '@made-of/contract';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { z } from 'zod';

import { Card } from '@/components/card';
import { Btn } from '@/components/feedback-sheet';
import { ItemTile } from '@/components/item-tile';
import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { TierName, type Tier } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { adminGet, adminWrite } from '@/lib/admin';
import { openWeb } from '@/lib/site';
import { kindLabel } from '@/lib/taxonomy';
import { toast } from '@/lib/toast';
import { useFetch } from '@/lib/use-fetch';

import { cap, fmtWhen } from './queue-parts';
import { adminMessage, ChoiceChips, Note, Section, SwitchRow, TextField } from './tool-parts';

type Detail = z.infer<(typeof Contract.ReviewItemDetail)['response']>;
type Item = Detail['item'];
type Status = Item['status'];
type Written = z.infer<(typeof Contract.ReviewItemWrite)['response']>;
type Kinds = z.infer<(typeof Contract.AdminKindsList)['response']>['kinds'];

const STATUSES: readonly { value: Status; label: string }[] = [
  { value: 'draft', label: 'Draft' },
  { value: 'review', label: 'Review' },
  { value: 'live', label: 'Live' },
];
const TIERS = (Object.keys(TierName) as Tier[]).map((t) => ({ value: t, label: TierName[t] }));

/** The phone's quick fields: the web item form minus the pictogram (Links and recipes stay on the web). */
interface Form {
  name: string;
  status: Status;
  tier: Tier;
  kind: string;
  /** '' for none (T-0813). */
  subkind: string;
  tags: string;
  fact: string;
  firstAppeared: string;
  symbol: string;
  isCanary: boolean;
  isCombineExcluded: boolean;
}

const toForm = (i: Item): Form => ({
  name: i.name,
  status: i.status,
  tier: i.tier,
  kind: i.kind,
  subkind: i.subkind ?? '',
  tags: i.tags.join(', '),
  fact: i.fact,
  firstAppeared: i.firstAppeared ?? '',
  symbol: i.symbol ?? '',
  isCanary: i.isCanary,
  isCombineExcluded: i.isCombineExcluded,
});

const splitTags = (s: string) =>
  s
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

/**
 * Only the fields that changed, as the web form's PATCH body. Sending less
 * than the web does matters: tier, kind, status and the two flags reload
 * the graph and end affected Combine runs, so an edit to the fact alone
 * shouldn't carry them.
 */
function diff(item: Item, f: Form): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (f.name.trim().toLowerCase() !== item.name) out.name = f.name;
  if (f.status !== item.status) out.status = f.status;
  if (f.tier !== item.tier) out.tier = f.tier;
  if (f.kind !== item.kind) out.kind = f.kind;
  if ((f.subkind || null) !== item.subkind) out.subkind = f.subkind || null;
  const tags = splitTags(f.tags);
  if (tags.join('\n') !== item.tags.join('\n')) out.tags = tags;
  if (f.fact !== item.fact) out.fact = f.fact;
  if ((f.firstAppeared.trim() || null) !== item.firstAppeared) out.firstAppeared = f.firstAppeared.trim() || null;
  if ((f.symbol.trim() || null) !== item.symbol) out.symbol = f.symbol.trim() || null;
  if (f.isCanary !== item.isCanary) out.isCanary = f.isCanary;
  if (f.isCombineExcluded !== item.isCombineExcluded) out.isCombineExcluded = f.isCombineExcluded;
  return out;
}

async function load(id: string): Promise<{ detail: Detail; kinds: Kinds | null }> {
  const [detail, kinds] = await Promise.all([
    adminGet<Detail>(`/api/admin/items/${encodeURIComponent(id)}`),
    // Every kind: top-level ones for the kind picker, sub-kinds (T-0802,
    // they carry a parent) for the sub-kind picker (T-0813).
    adminGet<{ kinds: Kinds }>('/api/admin/kinds').then(
      (r) => r.kinds,
      () => null,
    ),
  ]);
  return { detail, kinds };
}

/**
 * One item's quick fields (runbook Phase 4b step 4, T-0605), through the web
 * admin's routes: GET and PATCH /api/admin/items/:id, the kind list from
 * /api/admin/kinds. Links, recipes, the pictogram and delete stay on the
 * website (Phase 7 brings the dense editors).
 */
export function ItemEditScreen({ id }: { id: string }) {
  const f = useFetch(() => load(id), [id]);
  return (
    <Screen onRefresh={f.retry} refreshing={f.refreshing}>
      {!f.data ? (
        <>
          <Text variant="kicker">Admin · Items</Text>
          <LoadState loading={f.loading} error={f.error} retry={f.retry} />
        </>
      ) : (
        // Re-key on each load so the form starts from what the server holds.
        <Editor key={f.data.detail.item.updatedAt} detail={f.data.detail} kinds={f.data.kinds} onSaved={f.retry} />
      )}
    </Screen>
  );
}

function Editor({ detail, kinds, onSaved }: { detail: Detail; kinds: Kinds | null; onSaved: () => void }) {
  const c = useTheme();
  const [item, setItem] = useState(detail.item);
  const [form, setForm] = useState<Form>(() => toForm(detail.item));
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<Form>) => setForm((s) => ({ ...s, ...patch }));
  const changes = diff(item, form);
  const dirty = Object.keys(changes).length > 0;

  const tops = kinds?.filter((k) => !k.parent) ?? null;
  const kindOptions = (tops ?? [{ code: item.kind, label: kindLabel(item.kind) }]).map((k) => ({ value: k.code, label: k.label }));
  if (!kindOptions.some((k) => k.value === form.kind)) kindOptions.push({ value: form.kind, label: kindLabel(form.kind) });
  const subkindsOf = (kind: string) => (kinds ?? []).filter((k) => k.parent === kind).sort((a, b) => a.label.localeCompare(b.label));
  const subkindOptions = [{ value: '', label: 'None' }, ...subkindsOf(form.kind).map((k) => ({ value: k.code, label: k.label }))];
  if (form.subkind && !subkindOptions.some((k) => k.value === form.subkind)) subkindOptions.push({ value: form.subkind, label: form.subkind });

  async function save() {
    if (!form.name.trim()) {
      toast.error('An item needs a name.');
      return;
    }
    setSaving(true);
    try {
      const r = await adminWrite<Written>('PATCH', `/api/admin/items/${encodeURIComponent(item.id)}`, changes);
      setItem(r.item);
      setForm(toForm(r.item));
      const ended = r.invalidatedRuns ? ` ${r.invalidatedRuns} Combine run(s) ended.` : '';
      toast.show(`Saved.${ended}`);
      onSaved();
    } catch (e) {
      toast.error(`Save failed: ${adminMessage(e)}`);
    } finally {
      setSaving(false);
    }
  }

  const recipeLinks = detail.recipeLinks.length;
  return (
    <>
      <View style={styles.head}>
        <ItemTile name={item.name} tier={item.tier} symbol={item.symbol} kind={item.kind} size="md" />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text variant="kicker">Admin · Items</Text>
          <Text variant="title" accessibilityRole="header" numberOfLines={2}>
            {cap(item.name)}
          </Text>
          <Text variant="mono" style={{ fontSize: 11 }} selectable>
            {item.slug} · changed {fmtWhen(item.updatedAt)}
          </Text>
        </View>
      </View>

      <Section title="Core fields">
        <TextField label="Name" value={form.name} onChangeText={(v) => set({ name: v })} autoCapitalize="none" autoCorrect={false} />
        <ChoiceChips label="Status" options={STATUSES} value={form.status} onChange={(v) => set({ status: v })} />
        <ChoiceChips label="Tier" options={TIERS} value={form.tier} onChange={(v) => set({ tier: v })} />
        <ChoiceChips
          label="Kind"
          options={kindOptions}
          value={form.kind}
          // A sub-kind belongs to one kind: changing the kind clears it.
          onChange={(v) => set({ kind: v, subkind: subkindsOf(v).some((k) => k.code === form.subkind) ? form.subkind : '' })}
        />
        {subkindOptions.length > 1 ? (
          <ChoiceChips label="Sub-kind" options={subkindOptions} value={form.subkind} onChange={(v) => set({ subkind: v })} />
        ) : null}
        <TextField label="Fact" value={form.fact} onChangeText={(v) => set({ fact: v })} lines={4} />
        <TextField
          label="Tags"
          value={form.tags}
          onChangeText={(v) => set({ tags: v })}
          placeholder="comma, separated"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <TextField
          label="First appeared"
          value={form.firstAppeared}
          onChangeText={(v) => set({ firstAppeared: v })}
          placeholder="13.8bya · 385mya · 10ka · 1994 · -3500"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <TextField label="Symbol" value={form.symbol} onChangeText={(v) => set({ symbol: v })} autoCapitalize="none" autoCorrect={false} />
        <SwitchRow label="Canary" note="Flag this item as a canary (not public)." value={form.isCanary} onChange={(v) => set({ isCanary: v })} />
        <SwitchRow
          label="Exclude from Combine"
          note="Never deal or make in Combine, regardless of theme membership."
          value={form.isCombineExcluded}
          onChange={(v) => set({ isCombineExcluded: v })}
        />
        {('tier' in changes || 'kind' in changes || 'status' in changes || 'isCanary' in changes || 'isCombineExcluded' in changes) && (
          <Note tone={c.warn}>Saving reloads the graph and ends Combine runs that use this item.</Note>
        )}
        <View style={styles.actions}>
          <Btn label={saving ? 'Saving…' : dirty ? 'Save' : 'Saved'} primary onPress={save} disabled={saving || !dirty} />
          {dirty && <Btn label="Discard" onPress={() => setForm(toForm(item))} disabled={saving} />}
        </View>
      </Section>

      <Card style={{ gap: 10 }}>
        <Text variant="heading" accessibilityRole="header">
          Recipes and links
        </Text>
        <Text variant="muted" style={{ fontSize: 13 }}>
          {detail.recipes.length} recipe{detail.recipes.length === 1 ? '' : 's'} · {recipeLinks + detail.itemLinks.length} link
          {recipeLinks + detail.itemLinks.length === 1 ? '' : 's'} out · {detail.incomingLinks.length} incoming
        </Text>
        <Note>Links, recipes, the pictogram and deleting are edited on the website.</Note>
        <View style={{ alignSelf: 'flex-start' }}>
          <Btn label="Open on the web" onPress={() => openWeb(`/admin/items/${encodeURIComponent(item.id)}`)} />
        </View>
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
