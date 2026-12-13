import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { ActionGroup, ActionRow } from '@/components/action-row';
import { Card } from '@/components/card';
import { BigStat, RowGroup, ScoreRow, SectionTitle, StatTile, TileRow } from '@/components/score-parts';
import { Text } from '@/components/text';
import { Border, Fonts, TierFill, TierName, TileInk, type Tier } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { AccountStats } from '@/lib/api';

const titleCase = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const TIERS: Tier[] = ['F', 'N', 'M', 'C', 'P', 'S'];
const n = (x: number) => x.toLocaleString('en');
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const plural = (x: number, one: string) => `${n(x)} ${one}${x === 1 ? '' : 's'}`;

function pairs<T>(xs: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += 2) out.push(xs.slice(i, i + 2));
  return out;
}

export function hasStats(stats: AccountStats): boolean {
  const { combine, link } = stats;
  return combine.totalDiscovered > 0 || combine.totalRuns > 0 || combine.completions.length > 0 || link.played > 0;
}

/** Account's Stats row detail: "Best 12,480 · 42 games · Link streak 6". */
export function statsSummary(stats: AccountStats): string {
  if (!hasStats(stats)) return 'Your bests, collection and streaks, once you’ve played.';
  const parts: string[] = [];
  if (stats.combine.totalRuns > 0) parts.push(`Best ${n(stats.combine.bestScoreEver)}`, plural(stats.combine.totalRuns, 'game'));
  else if (stats.combine.totalDiscovered > 0) parts.push(`${n(stats.combine.totalDiscovered)} discovered`);
  if (stats.link.played > 0) parts.push(`Link streak ${stats.link.currentStreak}`);
  return parts.join(' · ');
}

/**
 * The Stats page (design A, T-0705; was the web's account StatsPanel): the
 * best score large, a tile per theme best, the collection with its tier
 * strip and completions, then Link's tiles. Same numbers as the web panel.
 */
export function StatsPanel({ stats }: { stats: AccountStats }) {
  const { combine, link } = stats;
  if (!hasStats(stats)) {
    return (
      <Card>
        <Text variant="muted">
          No stats yet. Play{' '}
          <Text variant="link" onPress={() => router.navigate({ pathname: '/combine', params: { mode: 'endless', theme: 'everything' } })}>
            Combine
          </Text>{' '}
          or{' '}
          <Text variant="link" onPress={() => router.navigate('/link')}>
            Link
          </Text>{' '}
          and your personal bests will show up here.
        </Text>
      </Card>
    );
  }
  const byBest = Object.entries(combine.bestByTheme).sort((a, b) => b[1].bestScore - a[1].bestScore);
  const top = byBest[0]?.[0];
  const themeTiles = [
    ...byBest.map(([theme, best]) => ({ key: theme, label: titleCase(theme), value: n(best.bestScore), note: 'best' })),
    ...Object.entries(combine.legacyBestByTheme ?? {}).map(([theme, best]) => ({
      key: `legacy-${theme}`,
      label: titleCase(theme),
      value: n(best.bestScore),
      note: 'best before missions',
    })),
  ];
  const bestNote = [top ? titleCase(top) : null, combine.totalRuns > 0 ? plural(combine.totalRuns, 'game') : 'no games yet', `${n(combine.totalScoreEver)} in total`]
    .filter(Boolean)
    .join(' · ');

  return (
    <View style={styles.page}>
      <View style={styles.section}>
        <SectionTitle title="Combine" />
        <BigStat label="Best score" value={n(combine.bestScoreEver)} note={bestNote} />
        {pairs(themeTiles).map((row) => (
          <TileRow key={row[0].key}>
            {row.map((t) => (
              <StatTile key={t.key} label={t.label} value={t.value} note={t.note} />
            ))}
            {row.length === 1 && <View style={{ flex: 1 }} />}
          </TileRow>
        ))}
      </View>

      <View style={styles.section}>
        <SectionTitle title="Collection" />
        <Collection stats={stats} />
        {combine.completions.length > 0 && (
          <RowGroup>
            {combine.completions.map((x, i) => (
              <ScoreRow
                key={`${x.themeCode}-${x.completedVersion}-${i}`}
                first={i === 0}
                title={`✓ ${x.themeLabel}`}
                sub={`Completed ${day(x.completedAt)}`}
                value={plural(x.itemCount, 'item')}
              />
            ))}
          </RowGroup>
        )}
      </View>

      <ActionGroup>
        <ActionRow first label="Game history" detail="Every game you’ve finished, with its score." onPress={() => router.push('/run-history')} />
        <ActionRow label="Collections" detail="Everything you’ve discovered, by theme." onPress={() => router.push('/collections')} />
      </ActionGroup>

      {link.played > 0 && (
        <View style={styles.section}>
          <SectionTitle title="Link" right={`${n(link.played)} ${link.played === 1 ? 'daily' : 'dailies'} played`} />
          <TileRow>
            <StatTile label="Streak" value={String(link.currentStreak)} note={`best ${link.bestStreak}`} />
            <StatTile label="Solved" value={String(link.solved)} note={`of ${link.played} played`} />
          </TileRow>
          <TileRow>
            <StatTile label="At par" value={String(link.atPar)} />
            <StatTile label="No hints" value={String(link.noHints)} />
            <StatTile
              label="Average"
              value={link.avgOverPar == null ? '—' : link.avgOverPar <= 0 ? 'par' : `+${link.avgOverPar.toFixed(1)}`}
              note="over par"
            />
          </TileRow>
          <ActionGroup>
            <ActionRow
              first
              label="Link leaderboard"
              detail="Today’s fewest moves from start to goal."
              onPress={() => router.navigate({ pathname: '/leaderboard', params: { game: 'link', t: String(Date.now()) } })}
            />
          </ActionGroup>
        </View>
      )}
    </View>
  );
}

/** Endless and daily counts, and a strip of tier-coloured counts. */
function Collection({ stats }: { stats: AccountStats }) {
  const c = useTheme();
  const { combine } = stats;
  return (
    <Card style={styles.collection}>
      <View style={styles.scopes}>
        <View style={styles.scope}>
          <Text style={[styles.k, { color: c.muted }]}>Endless</Text>
          <Text style={styles.scopeValue}>{n(combine.byScope.endless.total)}</Text>
        </View>
        <View style={styles.scope}>
          <Text style={[styles.k, { color: c.muted }]}>Daily</Text>
          <Text style={styles.scopeValue}>{n(combine.byScope.daily.total)}</Text>
        </View>
      </View>
      <View style={styles.tiers}>
        {TIERS.map((t) => (
          <View key={t} accessible accessibilityLabel={`${TierName[t]}: ${combine.byTier[t]}`} style={[styles.tier, { backgroundColor: TierFill[t] }]}>
            <Text style={styles.tierCount}>{combine.byTier[t]}</Text>
            <Text style={styles.tierLetter}>{t}</Text>
          </View>
        ))}
      </View>
      <Text variant="muted" style={{ fontSize: 13, lineHeight: 18 }}>
        By tier, Fundamental to System. Endless is shared across endless themes; daily is the daily puzzle’s own.
      </Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  page: { gap: 24 },
  section: { gap: 12 },
  collection: { padding: 16, gap: 14 },
  scopes: { flexDirection: 'row', gap: 12 },
  scope: { flex: 1, gap: 2 },
  k: { fontFamily: Fonts.mono, fontSize: 11, lineHeight: 16, letterSpacing: 1.2, textTransform: 'uppercase' },
  scopeValue: { fontFamily: Fonts.monoMedium, fontSize: 26, lineHeight: 32 },
  tiers: { flexDirection: 'row', gap: 6 },
  tier: { flex: 1, alignItems: 'center', gap: 2, paddingTop: 8, paddingBottom: 6, borderWidth: Border.width, borderColor: TileInk, borderRadius: 4 },
  tierCount: { fontFamily: Fonts.monoMedium, fontSize: 17, lineHeight: 22, color: TileInk },
  tierLetter: { fontFamily: Fonts.mono, fontSize: 10, lineHeight: 12, color: TileInk },
});
