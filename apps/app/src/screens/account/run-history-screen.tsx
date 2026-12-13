import { useMemo, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Card } from '@/components/card';
import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { BigStat, RowGroup, ScoreRow, SectionTitle, StatTile, TileRow } from '@/components/score-parts';
import { Segmented } from '@/components/segmented';
import { Text } from '@/components/text';
import { Border } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, type AccountRunHistory, type CombineDailyTheme, type CombineLeaderboardRow, type RunHistoryRun } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useFetch } from '@/lib/use-fetch';
import { PageHead, playCombine, SignedOutNote } from '@/screens/account/page-parts';

type Mode = RunHistoryRun['mode'];
type Filter = 'all' | 'endless' | 'daily';
const MODE_LABELS: Record<Mode, string> = { endless: 'Endless', fast: 'Fast', daily: 'Daily' };
// No Fast filter: the mode is retired (T-0582). Old fast runs still list
// under All, labelled Fast, as on the web.
const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'endless', label: 'Endless' },
  { value: 'daily', label: 'Daily' },
] as const;
const titleCase = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const n = (x: number) => x.toLocaleString('en');
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const plural = (x: number, one: string) => `${n(x)} ${one}${x === 1 ? '' : 's'}`;

function pairs<T>(xs: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += 2) out.push(xs.slice(i, i + 2));
  return out;
}

/** "Endless · level 7 · 64 made · 12 Dec"; a daily names its day. */
function runLine(r: RunHistoryRun): string {
  const parts = [r.daily ? `Daily ${r.daily}` : MODE_LABELS[r.mode]];
  if (typeof r.chapter === 'number') parts.push(`level ${r.chapter}`);
  parts.push(`${r.made} made`);
  if (!r.daily) parts.push(day(r.createdAt));
  return parts.join(' · ');
}

/**
 * The web's /account/combine (D12), as "Game history" in score design A
 * (T-0707): the best score large with theme tiles, the latest daily's board
 * as roomy rows, then recent games under a mode switch and theme chips.
 * Data from GET /api/account/combine, the loader the web page renders too
 * (finished games only, nothing from the engine); the board's rows from
 * the public Combine leaderboard, as on the web.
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
      <PageHead kicker="Account · Combine" title="Game history" intro="Your bests, the latest daily’s board and your 50 most recent games." />
      {!user ? (
        <SignedOutNote what="your game history" />
      ) : !f.data ? (
        <LoadState loading={f.loading} error={f.error} retry={f.retry} />
      ) : f.data.runs.length === 0 ? (
        <Card>
          <Text variant="muted">
            No Combine games yet. Play{' '}
            <Text variant="link" onPress={playCombine}>
              Combine
            </Text>{' '}
            and finished games will land here.
          </Text>
        </Card>
      ) : (
        <View style={{ gap: 24 }}>
          <Bests bests={f.data.bests} themes={f.data.themes} />
          {lb && (
            <DailyBoard
              day={lb.day}
              themeLabel={lb.themeLabel}
              me={user.handle ?? null}
              rows={board.data?.rows ?? null}
              state={board.data ? 'idle' : board.error ? 'error' : 'loading'}
            />
          )}
          <RunList runs={f.data.runs} themes={f.data.themes} />
        </View>
      )}
    </Screen>
  );
}

/** The best score large (games played, total), then a tile per theme best. */
export function Bests({ bests, themes }: { bests: AccountRunHistory['bests']; themes: AccountRunHistory['themes'] }) {
  const label = (code: string) => themes.find((t) => t.code === code)?.label ?? titleCase(code);
  const note = [bests.totalRuns > 0 ? plural(bests.totalRuns, 'game') : 'no games yet', `${n(bests.totalScoreEver)} in total`].join(' · ');
  return (
    <View style={styles.section}>
      <SectionTitle title="Personal bests" />
      <BigStat label="Best score" value={n(bests.bestScoreEver)} note={note} />
      {pairs(bests.byTheme).map((row) => (
        <TileRow key={row[0].theme}>
          {row.map((b) => (
            <StatTile key={b.theme} label={label(b.theme)} value={n(b.bestScore)} note="best" />
          ))}
          {row.length === 1 && <View style={{ flex: 1 }} />}
        </TileRow>
      ))}
    </View>
  );
}

/** The web's DailyLeaderboardCard: top ten, plus the player's own row when it's further down. */
function DailyBoard({
  day: boardDay,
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
  const myIndex = rows && me ? rows.findIndex((r) => r.handle === me) : -1;
  const top = rows?.slice(0, 10) ?? [];
  const mine = rows && myIndex >= 10 ? rows[myIndex] : null;
  const row = (r: CombineLeaderboardRow, rank: number, first: boolean) => (
    <ScoreRow
      key={`${rank}-${r.handle ?? 'anon'}`}
      first={first}
      lead={String(rank)}
      title={r.handle ?? 'anonymous'}
      badge={me !== null && r.handle === me ? 'You' : undefined}
      me={me !== null && r.handle === me}
      sub={`${r.turns} ${r.turns === 1 ? 'turn' : 'turns'} · ${r.manifestFound} found`}
      value={n(r.score)}
    />
  );
  return (
    <View style={styles.section}>
      <SectionTitle title="Daily leaderboard" right={myIndex >= 0 ? `You’re #${myIndex + 1}` : undefined} />
      <Text variant="muted">
        {themeLabel} · {boardDay}
      </Text>
      {state === 'loading' && <Text variant="muted">Loading…</Text>}
      {state === 'error' && <Text variant="muted">Couldn’t load the daily leaderboard.</Text>}
      {state === 'idle' && top.length === 0 && <Text variant="muted">No scores yet for this day.</Text>}
      {state === 'idle' && top.length > 0 && (
        <RowGroup>
          {top.map((r, i) => row(r, i + 1, i === 0))}
          {mine && row(mine, myIndex + 1, false)}
        </RowGroup>
      )}
    </View>
  );
}

/** Recent games: a mode switch and theme chips, then one row per game. */
export function RunList({ runs, themes }: { runs: RunHistoryRun[]; themes: AccountRunHistory['themes'] }) {
  const [mode, setMode] = useState<Filter>('all');
  const [theme, setTheme] = useState<string>('all');
  const shown = useMemo(
    () => runs.filter((r) => (mode === 'all' || r.mode === mode) && (theme === 'all' || r.theme === theme)),
    [runs, mode, theme],
  );
  return (
    <View style={styles.section}>
      <SectionTitle title="Recent games" right={`${shown.length} of ${runs.length}`} />
      <Segmented options={FILTERS} value={mode} onChange={setMode} label="Show games" />
      {themes.length > 1 && (
        <ChipGroup label="Theme">
          <Chip label="All" active={theme === 'all'} onPress={() => setTheme('all')} />
          {themes.map((t) => (
            <Chip key={t.code} label={t.label} active={theme === t.code} onPress={() => setTheme(t.code)} />
          ))}
        </ChipGroup>
      )}
      {shown.length === 0 ? (
        <Text variant="muted">No games match these filters.</Text>
      ) : (
        <RowGroup>
          {shown.map((r, i) => (
            <ScoreRow key={r.id} first={i === 0} title={r.themeLabel} sub={runLine(r)} value={n(r.score)} />
          ))}
        </RowGroup>
      )}
    </View>
  );
}

export function ChipGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Text variant="mono" style={styles.chipLabel}>
        {label}
      </Text>
      {children}
    </View>
  );
}

export function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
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
  section: { gap: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  chipLabel: { fontSize: 11, letterSpacing: 0.8, textTransform: 'uppercase', marginRight: 2 },
  chip: { borderWidth: Border.width, borderRadius: 3, paddingHorizontal: 10, paddingVertical: 6, minHeight: 32, justifyContent: 'center' },
});
