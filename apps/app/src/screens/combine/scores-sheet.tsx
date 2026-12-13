import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { ActionGroup, ActionRow } from '@/components/action-row';
import { LoadState } from '@/components/load-state';
import { BigStat, RowGroup, ScoreRow, StatTile, TileRow } from '@/components/score-parts';
import { Segmented } from '@/components/segmented';
import { Text } from '@/components/text';
import { type Palette } from '@/constants/theme';
import { api, type RunHistoryRun } from '@/lib/api';
import { deviceStore } from '@/lib/device-store';
import { openSignIn } from '@/lib/sign-in';
import { useFetch } from '@/lib/use-fetch';

import { bestKey } from './format';
import { SectionHead, Sheet, SheetHeader } from './sheets';

type Filter = 'all' | 'endless' | 'daily';
const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'endless', label: 'Endless' },
  { value: 'daily', label: 'Daily' },
] as const;
const RECENT = 5;
const MODE_LABEL: Record<RunHistoryRun['mode'], string> = { endless: 'Endless', fast: 'Fast', daily: 'Daily' };
const n = (x: number) => x.toLocaleString('en');
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const titleCase = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** "Endless · level 7 · 64 made · 12 Dec". */
function runLine(r: RunHistoryRun): string {
  const parts = [MODE_LABEL[r.mode]];
  if (typeof r.chapter === 'number') parts.push(`level ${r.chapter}`);
  parts.push(`${r.made} made`, day(r.createdAt));
  return parts.join(' · ');
}

/**
 * D24: ⋮ More → "Your scores" (design A, T-0704). Signed in: this theme's
 * best large, with this game's score; tiles for another theme's best and the
 * total; the newest games under an All / Endless / Daily switch; and a row
 * to every game (Run history). Data from GET /api/account/combine, no new
 * endpoint. Signed out: this device's best for the theme, and a row to sign
 * in.
 */
export function ScoresSheet({
  open,
  onClose,
  colors: c,
  signedIn,
  theme,
  themeName,
  season,
  current,
}: {
  open: boolean;
  onClose: () => void;
  colors: Palette;
  signedIn: boolean;
  theme: string;
  themeName: string;
  /** The score season the device bests are kept under (0: unknown yet). */
  season: number;
  /** This game's score so far (0 when over or not started). */
  current: number;
}) {
  const f = useFetch(() => (open && signedIn ? api.accountRunHistory() : Promise.resolve(null)), [open, signedIn]);
  const [filter, setFilter] = useState<Filter>('all');
  const local = season ? Number(deviceStore.get(bestKey(theme, 'endless', season)) ?? 0) || 0 : 0;
  const thisGame = current > 0 ? ` This game: ${n(current)}.` : '';

  function allGames() {
    onClose();
    router.navigate('/run-history');
  }

  if (!signedIn) {
    return (
      <Sheet open={open} onClose={onClose} colors={c} label="Your scores">
        <SheetHeader kicker="Your scores" title={themeName} colors={c} />
        <BigStat inSheet label="Best on this phone" value={n(local)} note={`${themeName}, endless. Kept on this device only.${thisGame}`} />
        <ActionGroup>
          <ActionRow
            first
            label="Sign in to keep your scores"
            detail="Your bests and games follow you to any device, and you can join the leaderboard."
            onPress={() => {
              onClose();
              openSignIn('Sign in to keep your scores.');
            }}
          />
        </ActionGroup>
      </Sheet>
    );
  }

  const data = f.data;
  const best = data?.bests.byTheme.find((b) => b.theme === theme)?.bestScore ?? 0;
  const other = data?.bests.byTheme.find((b) => b.theme !== theme);
  const label = (code: string) => data?.themes.find((t) => t.code === code)?.label ?? titleCase(code);
  const matching = data?.runs.filter((r) => filter === 'all' || r.mode === filter) ?? [];
  const shown = matching.slice(0, RECENT);
  const total = data?.bests.totalRuns ?? 0;

  return (
    <Sheet open={open} onClose={onClose} colors={c} label="Your scores" snapPoints={['half', 'full']}>
      <SheetHeader
        kicker="Your scores"
        title={themeName}
        note={data && total > 0 ? `${n(total)} ${total === 1 ? 'game' : 'games'}, all themes.` : undefined}
        colors={c}
      />
      {!data ? (
        <LoadState loading={f.loading} error={f.error} retry={f.retry} />
      ) : data.runs.length === 0 ? (
        <Text variant="muted">No finished games yet. Your best scores land here.</Text>
      ) : (
        <View style={{ gap: 16 }}>
          <BigStat inSheet label={`Best in ${themeName}`} value={n(best)} note={best > 0 ? `Your best in ${themeName}.${thisGame}` : `No finished ${themeName} games yet.${thisGame}`} />
          <TileRow>
            {other ? <StatTile inSheet label={label(other.theme)} value={n(other.bestScore)} note="best" /> : null}
            <StatTile inSheet label="Total" value={n(data.bests.totalScoreEver)} note="all games" />
          </TileRow>
          <View style={{ gap: 10 }}>
            <SectionHead label="Recent games" value={`${shown.length} of ${matching.length}`} colors={c} />
            <Segmented options={FILTERS} value={filter} onChange={setFilter} label="Show games" />
            {shown.length === 0 ? (
              <Text variant="muted">No {filter} games yet.</Text>
            ) : (
              <RowGroup inSheet>
                {shown.map((r, i) => (
                  <ScoreRow key={r.id} first={i === 0} title={r.themeLabel} sub={runLine(r)} value={n(r.score)} />
                ))}
              </RowGroup>
            )}
          </View>
          <ActionGroup>
            <ActionRow first label="All your games" detail="Every finished game, with filters by theme." onPress={allGames} />
          </ActionGroup>
        </View>
      )}
    </Sheet>
  );
}
