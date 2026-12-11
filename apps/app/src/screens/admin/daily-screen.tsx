import type * as Contract from '@made-of/contract';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { z } from 'zod';

import { Btn } from '@/components/feedback-sheet';
import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { Border, Fonts } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { adminGet, adminWrite } from '@/lib/admin';
import { openWeb } from '@/lib/site';
import { toast } from '@/lib/toast';
import { useFetch } from '@/lib/use-fetch';
import { PageHead } from '@/screens/account/page-parts';

import { FormSheet, Tag } from './queue-parts';
import { adminMessage, confirmAction, KeyValue, Note, Pills, Section, SwitchRow } from './tool-parts';

// The shared day key, by path until the app depends on @made-of/core (as screens/combine/core.ts does).
import { localDayKey } from '../../../../../packages/core/src/combine/daily-window';

type Daily = z.infer<(typeof Contract.AdminDaily)['response']>;
type Row = Daily['schedule'][number];
type Payload = NonNullable<Row['payload']>;
type Difficulty = z.infer<(typeof Contract.AdminDailyDifficulty)['response']>['status'];
type PoolMembers = z.infer<(typeof Contract.AdminDailyPoolMembers)['response']>;
type Regenerated = z.infer<(typeof Contract.AdminDailyRegenerate)['response']>;
type DayWritten = z.infer<(typeof Contract.AdminDailyDay)['response']>;
type ResetDone = z.infer<(typeof Contract.AdminDailyResetToday)['response']>;
type FailedDay = Extract<Regenerated, { ok: true }>['failed'][number];

const BASE = '/api/admin/combine/daily';

/**
 * The daily writes answer `{ ok: true }` on success; a difficulty map that's
 * still measuring answers 202 with `{ error, message }`, which isn't an HTTP
 * failure, so check `ok` too.
 */
function okOrThrow<T extends { ok?: unknown }>(r: T): Extract<T, { ok: true }> {
  if (r.ok !== true) throw new Error((r as { message?: string; error?: string }).message ?? (r as { error?: string }).error ?? 'request_failed');
  return r as Extract<T, { ok: true }>;
}

/** Schedule plus the id → name map for its lists (the pool's live items). */
async function load(): Promise<{ daily: Daily; names: Record<string, string> }> {
  const daily = await adminGet<Daily>(BASE);
  const names: Record<string, string> = {};
  const pool = daily.active ? daily.active.config.manifest?.pool || daily.active.themeCode : null;
  if (pool) {
    const members = await adminGet<PoolMembers>(`${BASE}/pool-members?pool=${encodeURIComponent(pool)}`).catch(() => null);
    for (const m of members?.items ?? []) names[m.id] = m.name;
  }
  return { daily, names };
}

/**
 * Combine daily on the phone (runbook Phase 4b step 4, T-0605), over the web
 * admin's routes (/admin/combine/daily). Shows the saved setup read-only, the
 * schedule (today and the next 29 days, past 14 on request) with each day's
 * core and bonus lists, Regenerate, a sheet per day to fill, reroll or save
 * it, and Rebuild today. The setup form and hand-picked lists stay on the
 * website. Day lists are the daily's answers: read fresh, never stored.
 */
export function DailyScreen() {
  const c = useTheme();
  const f = useFetch(load, []);
  const diff = useDifficulty(f.data?.daily.active?.themeCode ?? null);
  const [busy, setBusy] = useState<'regen' | 'reset' | null>(null);
  const [failed, setFailed] = useState<FailedDay[]>([]);
  const [showPast, setShowPast] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [restartToday, setRestartToday] = useState(false);
  const [wipeToday, setWipeToday] = useState(false);
  const myDay = localDayKey();

  const data = f.data;
  const active = data?.daily.active ?? null;
  const name = (id: string) => data?.names[id] ?? id;
  const schedule = data?.daily.schedule ?? [];
  const upcoming = schedule.filter((r) => !r.isPast);
  const past = schedule.filter((r) => r.isPast).reverse();
  const missing = upcoming.filter((r) => !r.payload || r.payload.manifest.length === 0);

  async function regenerate() {
    const ok = await confirmAction(
      'Regenerate upcoming days?',
      'Every day after today is rebuilt from the saved config. Today is left alone.',
      'Regenerate',
    );
    if (!ok) return;
    setBusy('regen');
    setFailed([]);
    try {
      const r = okOrThrow(await adminWrite<Regenerated>('POST', `${BASE}/regenerate`));
      setFailed(r.failed);
      const stale = r.difficultyFresh === false ? ' (using the previous difficulty map while it recomputes)' : '';
      const text = `Built ${r.written} day(s)${r.failed.length ? `, ${r.failed.length} couldn't be solved` : ''}${stale}.`;
      if (r.failed.length) toast.error(text);
      else toast.show(text);
      f.retry();
    } catch (e) {
      toast.error(adminMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function rebuildToday() {
    const ok = await confirmAction(
      'Rebuild today’s daily?',
      restartToday
        ? 'Today gets a new list from the saved config, and players who are mid-run start over on it.'
        : 'Today gets a new list from the saved config. Players who are mid-run keep the list they started with.',
      'Rebuild today',
    );
    if (!ok) return;
    if (wipeToday && !(await confirmAction('Also delete today’s finished run records?', 'This cannot be undone.', 'Delete results'))) return;
    setBusy('reset');
    try {
      const r = okOrThrow(
        await adminWrite<ResetDone>('POST', `${BASE}/reset-today`, {
          confirmDay: localDayKey(),
          wipeResults: wipeToday,
          restartInProgress: restartToday,
        }),
      );
      const parts = ['Today’s daily rebuilt.'];
      if (restartToday) parts.push(`Restarted ${r.restartedRuns ?? 0} run(s) in progress.`);
      if (wipeToday) parts.push(`Deleted ${r.deletedResults ?? 0} result(s).`);
      toast.show(parts.join(' '));
      f.retry();
    } catch (e) {
      toast.error(adminMessage(e));
    } finally {
      setBusy(null);
    }
  }

  function refresh() {
    f.retry();
    diff.retry();
  }

  return (
    <Screen onRefresh={refresh} refreshing={f.refreshing}>
      <PageHead
        kicker="Admin · Combine"
        title="Combine · Daily"
        intro="Review the schedule: what each day asks for. Fill a missing day, reroll one, or regenerate the days ahead."
      />
      {!data ? (
        <LoadState loading={f.loading} error={f.error} retry={f.retry} />
      ) : (
        <>
          <Section title="Setup">
            <DifficultyLine status={diff.status} />
            <Setup daily={data.daily} name={name} />
            <Note>The theme, list sizes, pins and partner bias are set on the website.</Note>
            <View style={{ alignSelf: 'flex-start' }}>
              <Btn label="Edit setup on the web" onPress={() => openWeb('/admin/combine/daily')} />
            </View>
          </Section>

          <Section
            title="Schedule"
            hint="Today and the next 29 days. A nightly job fills any missing upcoming days from the saved config. Regenerate rebuilds every day after today; today itself only changes through Edit or Rebuild today.">
            <View style={styles.actions}>
              <Btn
                label={busy === 'regen' ? 'Building…' : 'Regenerate upcoming days'}
                onPress={regenerate}
                disabled={busy !== null || !active}
              />
            </View>
            <Note tone={missing.length ? c.warn : undefined}>
              {upcoming.length - missing.length} of {upcoming.length} upcoming days have a daily
              {missing.length > 0 ? ` · ${missing.length} missing` : ''}
            </Note>
            {failed.length > 0 && <FailedDays failed={failed} name={name} />}
            {schedule.length === 0 ? (
              <Note>No schedule yet. Save a config on the website, then Regenerate.</Note>
            ) : (
              <View style={[styles.list, { borderColor: c.line }]}>
                {upcoming.map((r) => (
                  <DayRow key={r.day} row={r} today={r.day === myDay} name={name} onPress={active ? () => setEditing(r) : undefined} />
                ))}
              </View>
            )}
            {past.length > 0 && (
              <>
                <Pressable onPress={() => setShowPast((v) => !v)} accessibilityRole="button" hitSlop={8} style={{ minHeight: 44, justifyContent: 'center' }}>
                  <Text variant="link">{showPast ? 'Hide' : 'Show'} the past {past.length} days</Text>
                </Pressable>
                {showPast && (
                  <View style={[styles.list, { borderColor: c.line }]}>
                    {past.map((r) => (
                      <DayRow key={r.day} row={r} today={false} name={name} />
                    ))}
                  </View>
                )}
              </>
            )}
          </Section>

          {active && (
            <Section
              title="Rebuild today"
              tone={c.warn}
              hint={`Give today (${myDay}, your local date) a fresh list from the saved config. To reroll today’s list instead, tap today’s row. Collections are never touched.`}>
              <SwitchRow
                label="Restart players who are mid-run"
                note="They start over on the new list."
                value={restartToday}
                onChange={setRestartToday}
                disabled={busy !== null}
              />
              <SwitchRow
                label="Also delete today’s finished player results"
                note="Clears today’s leaderboard."
                value={wipeToday}
                onChange={setWipeToday}
                disabled={busy !== null}
              />
              <View style={{ alignSelf: 'flex-start' }}>
                <Btn label={busy === 'reset' ? '…' : 'Rebuild today’s daily'} tone="bad" onPress={rebuildToday} disabled={busy !== null} />
              </View>
            </Section>
          )}
        </>
      )}
      <DaySheet
        row={editing}
        names={data?.names ?? {}}
        configPins={active?.config.manifest?.pins ?? []}
        onClose={() => setEditing(null)}
        onSaved={(summary) => {
          toast.show(summary);
          f.retry();
        }}
      />
    </Screen>
  );
}

/** The difficulty cache status; polls while it's computing, as the web page does. */
function useDifficulty(theme: string | null) {
  const [status, setStatus] = useState<Difficulty | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!theme) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async () => {
      try {
        const r = await adminGet<{ status: Difficulty }>(`${BASE}/difficulty`);
        if (!live) return;
        setStatus(r.status);
        if (r.status.state === 'computing') timer = setTimeout(poll, 4000);
      } catch {
        // Advisory, as on the web: say nothing.
      }
    };
    void poll();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [theme, tick]);
  return { status, retry: () => setTick((t) => t + 1) };
}

function DifficultyLine({ status }: { status: Difficulty | null }) {
  const c = useTheme();
  if (!status) return null;
  const text =
    status.state === 'ready'
      ? `Item difficulty measured ${new Date(status.computedAt).toLocaleString()} (${status.items} items).`
      : status.state === 'computing'
        ? status.hasPrevious
          ? `Updating item difficulty for the current KB… ${status.done}/${status.total} (unchanged items are reused). Builds use the previous measurement until this finishes.`
          : `Measuring item difficulty for the first time… ${status.done}/${status.total}. Daily builds (Reroll, Regenerate) are paused until this finishes.`
        : 'Item difficulty hasn’t been measured for this theme yet.';
  return <Note tone={status.state === 'ready' ? undefined : c.warn}>{text}</Note>;
}

function Setup({ daily, name }: { daily: Daily; name: (id: string) => string }) {
  const a = daily.active;
  const label = (code: string) => daily.themes.find((t) => t.code === code)?.label ?? code;
  if (!a) return <Note>No daily is set up yet.</Note>;
  const m = a.config.manifest;
  return (
    <View style={{ gap: 6 }}>
      <KeyValue label="Daily theme" value={label(a.themeCode)} />
      <KeyValue label="Daily" value={m ? 'On' : 'Off (players see “Check back tomorrow”)'} />
      {m && (
        <>
          <KeyValue label="Core items" value={String(m.size)} />
          <KeyValue label="Bonus items" value={String(m.bonusSize ?? 0)} />
          <KeyValue label="Target filter" value={m.pool ? label(m.pool) : 'Same as daily theme'} />
          <KeyValue label="Partner bias" value={String(m.partnerBias ?? 0.3)} />
          <KeyValue label={`Pins (${m.pins?.length ?? 0})`} value={m.pins?.length ? m.pins.map(name).join(', ') : 'No pins.'} />
        </>
      )}
    </View>
  );
}

function FailedDays({ failed, name }: { failed: FailedDay[]; name: (id: string) => string }) {
  const c = useTheme();
  return (
    <View style={[styles.panel, { borderColor: c.warn, backgroundColor: c.bg }]}>
      <Text style={{ fontFamily: Fonts.bold, color: c.warn, fontSize: 14 }}>Days the solver couldn’t build</Text>
      <Note>These days have no daily. Edit a day to reroll it, or change the setup on the website and regenerate.</Note>
      {failed.map((d) => (
        <Text key={d.day} style={{ fontSize: 13 }}>
          <Text variant="mono">{d.day}</Text>
          {d.reason === 'unreachable_pin' ? ` — pin can't be made: ${d.items.map(name).join(', ')}` : ' — no solvable list found'}
        </Text>
      ))}
    </View>
  );
}

function checkLine(p: Payload | null): string {
  if (!p?.meta) return '—';
  if (p.meta.source === 'explicit') return 'hand-picked';
  return `${p.meta.turnsToSolve ?? '—'} turns${p.meta.reducedFrom ? ` · core cut from ${p.meta.reducedFrom}` : ''}`;
}

/** One day of the schedule: the web table's row as a list row. Tap to edit or fill (today and later). */
function DayRow({ row, today, name, onPress }: { row: Row; today: boolean; name: (id: string) => string; onPress?: () => void }) {
  const c = useTheme();
  const p = row.payload;
  const hole = !p || p.manifest.length === 0;
  const tappable = !row.isPast && !!onPress;
  const body = (
    <>
      <View style={styles.dayHead}>
        <Text variant="mono" style={{ color: c.ink, fontSize: 13 }}>
          {row.day}
        </Text>
        {today ? <Tag label="Today" filled tone={c.ink} /> : row.isLive ? <Tag label="Live" /> : null}
        <View style={{ flex: 1 }} />
        <Text variant="muted" style={{ fontSize: 12 }}>
          {checkLine(p)}
        </Text>
        {tappable && (
          <Text style={{ fontFamily: Fonts.bold, fontSize: 12, color: c.accent }}>{p ? 'Edit' : 'Fill'}</Text>
        )}
      </View>
      {hole ? (
        <Text style={{ fontSize: 13, color: row.isPast ? c.muted : c.warn }}>{p ? 'No daily (empty list)' : row.isPast ? '—' : 'Missing'}</Text>
      ) : (
        <>
          <Pills names={p.manifest.map(name)} label="CORE" />
          {(p.bonus?.length ?? 0) > 0 && <Pills names={p.bonus!.map(name)} dashed label="BONUS" />}
        </>
      )}
    </>
  );
  const style = [styles.day, { borderBottomColor: c.line, opacity: row.isPast ? 0.6 : 1 }, today && { backgroundColor: c.bg }];
  if (!tappable) return <View style={style}>{body}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${row.day}${today ? ', today' : ''}: ${hole ? 'missing' : `${p!.manifest.length} core items`}. ${p ? 'Edit' : 'Fill'}`}
      style={({ pressed }) => [...style, pressed && { backgroundColor: c.soft }]}>
      {body}
    </Pressable>
  );
}

/**
 * One day's sheet (the web's Edit day modal, solver mode): the day's lists,
 * Reroll (a dry run with a fresh salt, shown until Save), and Save. A
 * missing day gets Fill, which builds it with the solver. Today asks whether
 * mid-run players start over. Pins for one day and hand-picked lists stay
 * on the website.
 */
function DaySheet({
  row,
  names,
  configPins,
  onClose,
  onSaved,
}: {
  row: Row | null;
  names: Record<string, string>;
  configPins: string[];
  onClose: () => void;
  onSaved: (summary: string) => void;
}) {
  return (
    <FormSheet open={row !== null} title={row ? `${row.payload ? 'Edit daily' : 'Fill daily'} · ${row.day}` : ''} onDismiss={onClose}>
      {row ? <DayBody key={row.day} row={row} names={names} configPins={configPins} onClose={onClose} onSaved={onSaved} /> : null}
    </FormSheet>
  );
}

function DayBody({
  row,
  names,
  configPins,
  onClose,
  onSaved,
}: {
  row: Row;
  names: Record<string, string>;
  configPins: string[];
  onClose: () => void;
  onSaved: (summary: string) => void;
}) {
  const c = useTheme();
  const current = row.payload;
  const isToday = row.isLive;
  const name = (id: string) => names[id] ?? id;
  // The day's own extra pins (beyond the config's) are kept on every save.
  const extraPins = useMemo(() => {
    const config = new Set(configPins);
    return (current?.config.manifest?.pins ?? []).filter((p) => !config.has(p));
  }, [current, configPins]);
  const [draft, setDraft] = useState<{ salt: number; manifest: string[]; bonus: string[] } | null>(null);
  const [busy, setBusy] = useState<'save' | 'reroll' | null>(null);
  const [restart, setRestart] = useState(false);
  const [wipe, setWipe] = useState(false);

  const manifest = draft?.manifest ?? current?.manifest ?? [];
  const bonus = draft?.bonus ?? current?.bonus ?? [];
  const path = `${BASE}/${encodeURIComponent(row.day)}`;

  async function reroll() {
    setBusy('reroll');
    try {
      // A fresh salt per tap; Save rebuilds with it (the same salt makes the same list).
      const salt = Math.floor(Math.random() * 1_000_000);
      const r = okOrThrow(await adminWrite<DayWritten>('PUT', path, { extraPins, rerollSalt: salt, dryRun: true }));
      setDraft({ salt, manifest: r.payload.manifest, bonus: r.payload.bonus ?? [] });
    } catch (e) {
      toast.error(adminMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (current && !draft) {
      onClose();
      return;
    }
    if (isToday) {
      const ok = await confirmAction(
        'Save today’s list?',
        restart
          ? 'Today gets this list, and players who are mid-run start over on it.'
          : 'Today gets this list. Players who are mid-run keep the list they started with.',
        'Save',
      );
      if (!ok) return;
      if (wipe && !(await confirmAction('Also delete today’s finished run records?', 'This cannot be undone.', 'Delete results'))) return;
    }
    setBusy('save');
    try {
      const r = okOrThrow(
        await adminWrite<DayWritten>('PUT', path, {
          extraPins,
          rerollSalt: draft?.salt ?? current?.meta?.salt ?? null,
          ...(isToday ? { restartInProgress: restart, wipeResults: wipe } : {}),
        }),
      );
      const extras: string[] = [];
      if (isToday && restart) extras.push(`restarted ${r.restartedRuns} run(s) in progress`);
      if (isToday && wipe) extras.push(`deleted ${r.deletedResults} result(s)`);
      onSaved(`Updated ${row.day}${extras.length ? ` · ${extras.join(' · ')}` : ''}.`);
      onClose();
    } catch (e) {
      toast.error(adminMessage(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <View style={{ gap: 14 }}>
      <Text variant="mono" style={{ fontSize: 11 }}>
        {current ? `seed ${current.seed} · ${checkLine(current)}` : 'not scheduled'}
      </Text>
      <Note>
        {current
          ? 'Reroll asks the solver for a different list; Save keeps it. The seed stays the same, so the board layout doesn’t change.'
          : 'Fill builds this day’s list with the solver from the saved config.'}
      </Note>
      {isToday && (
        <View style={[styles.panel, { borderColor: c.warn, backgroundColor: c.bg }]}>
          <Text style={{ fontSize: 13, lineHeight: 18 }}>
            <Text style={{ fontFamily: Fonts.bold, color: c.warn, fontSize: 13 }}>Editing today’s row.</Text> Choose whether players who are
            already mid-run should start over on the new list.
          </Text>
        </View>
      )}
      {manifest.length > 0 ? (
        <View style={{ gap: 6 }}>
          {draft && <Note tone={c.accent}>Rerolled: not saved yet.</Note>}
          <Pills names={manifest.map(name)} label="CORE" />
          {bonus.length > 0 && <Pills names={bonus.map(name)} dashed label="BONUS" />}
        </View>
      ) : current ? (
        <Note tone={c.warn}>No daily (empty list).</Note>
      ) : null}
      {configPins.length + extraPins.length > 0 && (
        <Pills names={[...configPins, ...extraPins].map(name)} label="PINS" />
      )}
      {isToday && (
        <View>
          <SwitchRow label="Restart players who are mid-run" note="They start over on the new list." value={restart} onChange={setRestart} disabled={busy !== null} />
          <SwitchRow label="Also delete today’s finished player results" note="Clears today’s leaderboard." value={wipe} onChange={setWipe} disabled={busy !== null} />
        </View>
      )}
      <View style={styles.actions}>
        {current && <Btn label={busy === 'reroll' ? '…' : 'Reroll'} onPress={reroll} disabled={busy !== null} />}
        <Btn
          label={busy === 'save' ? 'Saving…' : current ? 'Save' : 'Fill'}
          primary
          onPress={save}
          disabled={busy !== null || (!!current && !draft)}
        />
      </View>
      <Note>To pin items for this day or hand-pick its list, use the website.</Note>
      <View style={{ alignSelf: 'flex-start' }}>
        <Btn label="Open on the web" onPress={() => openWeb('/admin/combine/daily')} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  list: { borderTopWidth: StyleSheet.hairlineWidth },
  day: { gap: 6, paddingVertical: 10, paddingHorizontal: 4, borderBottomWidth: StyleSheet.hairlineWidth, minHeight: 56 },
  dayHead: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  panel: { borderWidth: Border.width, borderRadius: 3, padding: 10, gap: 6 },
});
