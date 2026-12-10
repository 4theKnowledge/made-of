import { useMemo, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Card } from '@/components/card';
import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { Border, Fonts } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, type AccountRunHistory, type CombineDailyTheme, type CombineLeaderboardRow, type RunHistoryRun } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useFetch } from '@/lib/use-fetch';
import { fmtDay, Grid, PageHead, playCombine, SignedOutNote, Stat } from '@/screens/account/page-parts';

type Mode = RunHistoryRun['mode'];
const MODE_LABELS: Record<Mode, string> = { endless: 'Endless', fast: 'Fast', daily: 'Daily' };
const MODES: readonly (Mode | 'all')[] = ['all', 'endless', 'fast', 'daily'];
const titleCase = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/**
 * The web's /account/combine, "Run history" (D12): the page head, then
 * Personal bests, the most recent daily's leaderboard, and Recent runs with
 * the Mode and Theme filters. Data from GET /api/account/combine, the loader
 * the web page renders too (finished runs only, nothing from the engine);
 * the board's rows from the public Combine leaderboard, as on the web.
 */
export function RunHistoryScreen() {
  const session = useSession();
  const user = session.user;
  const f = useFetch(() => (user ? api.accountRunHistory() : Promise.resolve(null)), [user?.id ?? null]);
  const lb = f.data?.leaderboard ?? null;
  const board = useFetch(
    () => (lb ? api.combineLeaderboard(lb.day, lb.theme as CombineDailyTheme) : Promise.resolve(null)),
    [lb?.day ?? null, lb?.theme ?? null],
  );

  function refresh() {
    f.retry();
    board.retry();
  }

  return (
    <Screen onRefresh={user ? refresh : undefined} refreshing={f.refreshing}>
      <PageHead
        kicker="Account · Combine"
        title="Your Combine history"
        intro="Your 50 most recent Combine runs, your personal bests per theme, and the current daily leaderboard."
      />
      {!user ? (
        <SignedOutNote what="your Combine history" />
      ) : !f.data ? (
        <LoadState loading={f.loading} error={f.error} retry={f.retry} />
      ) : f.data.runs.length === 0 ? (
        <Card>
          <Text variant="muted">
            No Combine runs yet. Play{' '}
            <Text variant="link" onPress={playCombine}>
              Combine
            </Text>{' '}
            and finished games will land here.
          </Text>
        </Card>
      ) : (
        <>
          <Bests bests={f.data.bests} />
          {lb && (
            <DailyBoard
              day={lb.day}
              themeLabel={lb.themeLabel}
              me={user.handle ?? null}
              rows={board.data?.rows ?? null}
              state={board.data ? 'idle' : board.error ? 'error' : 'loading'}
            />
          )}
          <Section title="Recent runs" hint="Up to 50 most recent finished runs.">
            <RunList runs={f.data.runs} themes={f.data.themes} />
          </Section>
        </>
      )}
    </Screen>
  );
}

function Section({ title, hint, right, children }: { title: string; hint?: string; right?: ReactNode; children: ReactNode }) {
  return (
    <Card style={{ gap: 12 }}>
      <View style={styles.head}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="heading" accessibilityRole="header">
            {title}
          </Text>
          {hint ? (
            <Text variant="muted" style={{ fontSize: 13 }}>
              {hint}
            </Text>
          ) : null}
        </View>
        {right}
      </View>
      {children}
    </Card>
  );
}

export function Bests({ bests }: { bests: AccountRunHistory['bests'] }) {
  return (
    <Section title="Personal bests">
      <Grid>
        <Stat
          label="Best score"
          value={bests.bestScoreEver.toLocaleString()}
          hint={bests.totalRuns > 0 ? `across ${bests.totalRuns} runs` : 'no runs yet'}
        />
        <Stat label="Total score" value={bests.totalScoreEver.toLocaleString()} />
        {bests.byTheme.map((b) => (
          <Stat key={b.theme} label={`Best — ${titleCase(b.theme)}`} value={b.bestScore.toLocaleString()} />
        ))}
        {bests.byFastTheme.map((b) => (
          <Stat
            key={`fast-${b.theme}`}
            label={`Best — ${titleCase(b.theme)} · Fast`}
            value={b.bestScore.toLocaleString()}
            hint={`${b.totalRuns} fast run${b.totalRuns === 1 ? '' : 's'}`}
          />
        ))}
      </Grid>
    </Section>
  );
}

/** The web's DailyLeaderboardCard: top ten, plus the player's own row when it's further down. */
function DailyBoard({
  day,
  themeLabel,
  me,
  rows,
  state,
}: {
  day: string;
  themeLabel: string;
  me: string | null;
  rows: CombineLeaderboardRow[] | null;
  state: 'idle' | 'loading' | 'error';
}) {
  const c = useTheme();
  const myIndex = rows && me ? rows.findIndex((r) => r.handle === me) : -1;
  const top = rows?.slice(0, 10) ?? [];
  const mine = rows && myIndex >= 10 ? rows[myIndex] : null;
  return (
    <Section
      title="Daily leaderboard"
      hint={`${themeLabel} · ${day}`}
      right={
        myIndex >= 0 ? (
          <Text style={{ fontFamily: Fonts.mono, fontSize: 14, color: c.ink }} accessibilityLabel={`Your rank: ${myIndex + 1}`}>
            <Text style={{ color: c.muted, fontSize: 11, fontFamily: Fonts.mono }}>Your rank </Text>#{myIndex + 1}
          </Text>
        ) : null
      }>
      {state === 'loading' && <Text variant="muted" style={{ fontSize: 13 }}>Loading…</Text>}
      {state === 'error' && <Text variant="muted" style={{ fontSize: 13 }}>Couldn’t load today’s leaderboard.</Text>}
      {state === 'idle' && top.length === 0 && <Text variant="muted" style={{ fontSize: 13 }}>No scores yet for this day.</Text>}
      {state === 'idle' && top.length > 0 && (
        <View style={{ gap: 4 }}>
          {top.map((row, i) => (
            <BoardRow key={`${i}-${row.handle ?? 'anon'}`} rank={i + 1} row={row} isMe={me !== null && row.handle === me} />
          ))}
          {mine && (
            <>
              <Text variant="muted" style={{ fontSize: 11, textAlign: 'center' }} aria-hidden>
                …
              </Text>
              <BoardRow rank={myIndex + 1} row={mine} isMe />
            </>
          )}
        </View>
      )}
    </Section>
  );
}

function BoardRow({ rank, row, isMe }: { rank: number; row: CombineLeaderboardRow; isMe: boolean }) {
  const c = useTheme();
  return (
    <View
      accessible
      style={[styles.row, { borderColor: isMe ? c.ink : c.line, backgroundColor: isMe ? `${c.accent}1A` : c.surface }]}>
      <Text style={{ fontFamily: Fonts.mono, fontSize: 13, color: c.muted, width: 24 }}>{rank}</Text>
      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'baseline', gap: 6, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontFamily: isMe ? Fonts.bold : Fonts.medium, fontSize: 13, flexShrink: 1 }}>
          {row.handle ?? 'anonymous'}
        </Text>
        {isMe && <Text style={[styles.badgeText, { color: c.accent }]}>you</Text>}
      </View>
      <Text style={{ fontFamily: Fonts.mono, fontSize: 12, color: c.muted }}>
        <Text style={{ fontFamily: Fonts.monoMedium, color: c.ink }}>{row.manifestFound}</Text> found · {row.turns}t ·{' '}
        {row.score.toLocaleString()}
      </Text>
    </View>
  );
}

/** The web's RunHistoryList: Mode and Theme chips, then one row per run. */
export function RunList({ runs, themes }: { runs: RunHistoryRun[]; themes: AccountRunHistory['themes'] }) {
  const c = useTheme();
  const [mode, setMode] = useState<Mode | 'all'>('all');
  const [theme, setTheme] = useState<string>('all');
  const shown = useMemo(
    () => runs.filter((r) => (mode === 'all' || r.mode === mode) && (theme === 'all' || r.theme === theme)),
    [runs, mode, theme],
  );
  return (
    <View style={{ gap: 12 }}>
      <ChipGroup label="Mode">
        {MODES.map((m) => (
          <Chip key={m} label={m === 'all' ? 'All' : MODE_LABELS[m]} active={mode === m} onPress={() => setMode(m)} />
        ))}
      </ChipGroup>
      {themes.length > 1 && (
        <ChipGroup label="Theme">
          <Chip label="All" active={theme === 'all'} onPress={() => setTheme('all')} />
          {themes.map((t) => (
            <Chip key={t.code} label={t.label} active={theme === t.code} onPress={() => setTheme(t.code)} />
          ))}
        </ChipGroup>
      )}
      {shown.length === 0 ? (
        <Text variant="muted">No runs match these filters.</Text>
      ) : (
        <View style={{ gap: 6 }}>
          {shown.map((r) => (
            <View key={r.id} accessible style={[styles.run, { borderColor: c.line, backgroundColor: c.surface }]}>
              <View style={styles.runLeft}>
                <Text style={{ fontFamily: Fonts.bold, fontSize: 14 }}>{r.themeLabel}</Text>
                <Text style={[styles.badge, { color: c.muted, borderColor: c.line }]}>{MODE_LABELS[r.mode]}</Text>
                {r.daily ? <Text variant="mono" style={{ fontSize: 11 }}>{r.daily}</Text> : null}
                {typeof r.chapter === 'number' ? (
                  <Text variant="muted" style={{ fontSize: 11 }}>
                    ch. {r.chapter}
                  </Text>
                ) : null}
              </View>
              <Text style={{ fontFamily: Fonts.mono, fontSize: 13, color: c.muted }}>
                <Text style={{ fontFamily: Fonts.monoMedium, color: c.ink }}>{r.score.toLocaleString()}</Text> · {r.made} made ·{' '}
                {fmtDay(r.createdAt)}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

function ChipGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Text variant="mono" style={styles.chipLabel}>
        {label}
      </Text>
      {children}
    </View>
  );
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: active, checked: active }}
      hitSlop={4}
      style={({ pressed }) => [
        styles.chip,
        { borderColor: active ? c.selected : c.line, backgroundColor: active ? c.selected : pressed ? c.soft : 'transparent' },
      ]}>
      <Text style={{ fontSize: 12, lineHeight: 16, color: active ? c.onSelected : c.ink }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  row: { flexDirection: 'row', alignItems: 'baseline', gap: 8, paddingHorizontal: 10, paddingVertical: 6, borderWidth: Border.width, borderRadius: 3 },
  badgeText: { fontSize: 10, letterSpacing: 0.8, textTransform: 'uppercase', fontFamily: Fonts.mono },
  run: { gap: 4, paddingHorizontal: 12, paddingVertical: 8, borderWidth: Border.width, borderRadius: 3 },
  runLeft: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 8 },
  badge: { fontSize: 10, lineHeight: 14, letterSpacing: 0.8, textTransform: 'uppercase', borderWidth: 1, borderRadius: 2, paddingHorizontal: 6, fontFamily: Fonts.mono },
  chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  chipLabel: { fontSize: 11, letterSpacing: 0.8, textTransform: 'uppercase', marginRight: 2 },
  chip: { borderWidth: Border.width, borderRadius: 3, paddingHorizontal: 10, paddingVertical: 6, minHeight: 32, justifyContent: 'center' },
});
