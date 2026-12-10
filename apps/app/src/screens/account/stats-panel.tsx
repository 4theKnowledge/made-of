import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { Border, Fonts, TierName, type Tier } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { AccountStats } from '@/lib/api';

const titleCase = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const TIERS: Tier[] = ['F', 'N', 'M', 'C', 'P', 'S'];
const fmtDate = (iso: string) => iso.slice(0, 10);

/**
 * The web's account stats panel (StatsPanel.tsx): Combine bests, collections
 * and tiers, completions, then Link. Same labels and order. The web's "Run
 * history" and "Collections" links wait for their endpoints (runbook Phase 3:
 * /api/account/combine and /api/account/collections).
 */
export function StatsPanel({ stats }: { stats: AccountStats }) {
  const c = useTheme();
  const { combine, link } = stats;
  const nothingYet = combine.totalDiscovered === 0 && combine.totalRuns === 0 && combine.completions.length === 0 && link.played === 0;
  if (nothingYet) {
    return (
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
    );
  }
  const byBest = <T extends { bestScore: number }>(o: Record<string, T>) => Object.entries(o).sort((a, b) => b[1].bestScore - a[1].bestScore);

  return (
    <View style={{ gap: 20 }}>
      <View style={{ gap: 12 }}>
        <Text variant="mono" style={styles.h4} accessibilityRole="header">
          Combine
        </Text>
        <Grid>
          <Stat label="Best score" value={combine.bestScoreEver.toLocaleString()} hint={combine.totalRuns > 0 ? `across ${combine.totalRuns} runs` : 'no runs yet'} />
          <Stat label="Total score" value={combine.totalScoreEver.toLocaleString()} />
          {byBest(combine.bestByTheme).map(([theme, best]) => (
            <Stat key={theme} label={`Best — ${titleCase(theme)}`} value={best.bestScore.toLocaleString()} />
          ))}
          {Object.entries(combine.legacyBestByTheme ?? {}).map(([theme, best]) => (
            <Stat
              key={`legacy-${theme}`}
              label={`Best — ${titleCase(theme)} · before missions`}
              value={best.bestScore.toLocaleString()}
              hint="old scoring, kept for the record"
            />
          ))}
          {byBest(combine.bestByFastTheme).map(([theme, best]) => (
            <Stat
              key={`fast-${theme}`}
              label={`Best — ${titleCase(theme)} · Fast`}
              value={best.bestScore.toLocaleString()}
              hint={`${best.totalRuns} fast run${best.totalRuns === 1 ? '' : 's'}`}
            />
          ))}
        </Grid>
        <Grid>
          <Stat label="Endless collection" value={String(combine.byScope.endless.total)} hint="shared across endless themes" />
          <Stat label="Daily collection" value={String(combine.byScope.daily.total)} hint="daily puzzle only" />
        </Grid>
        <Grid columns={3}>
          {TIERS.map((t) => (
            <Stat key={t} label={TierName[t]} value={String(combine.byTier[t])} />
          ))}
        </Grid>
        {combine.completions.length > 0 && (
          <View style={{ gap: 6 }}>
            <Text variant="mono" style={styles.label}>
              Completions
            </Text>
            {combine.completions.map((x, i) => (
              <View key={`${x.themeCode}-${x.completedVersion}-${i}`} style={[styles.completion, { borderColor: c.line, backgroundColor: c.surface }]}>
                <Text style={{ fontFamily: Fonts.bold, flexShrink: 1 }}>✓ {x.themeLabel}</Text>
                <Text variant="mono" style={{ fontSize: 12 }}>
                  {x.itemCount} items · {fmtDate(x.completedAt)}
                </Text>
              </View>
            ))}
          </View>
        )}
      </View>

      {link.played > 0 && (
        <View style={{ gap: 12 }}>
          <View style={styles.headRow}>
            <Text variant="mono" style={styles.h4} accessibilityRole="header">
              Link
            </Text>
            <Pressable
              onPress={() => router.navigate({ pathname: '/leaderboard', params: { game: 'link', t: String(Date.now()) } })}
              accessibilityRole="link"
              hitSlop={8}>
              <Text variant="link" style={{ fontSize: 13 }}>
                Leaderboard →
              </Text>
            </Pressable>
          </View>
          <Grid>
            <Stat label="Solved" value={String(link.solved)} hint={`of ${link.played} daily${link.played === 1 ? '' : 's'} played`} />
            <Stat label="Current streak" value={String(link.currentStreak)} hint={`best ${link.bestStreak}`} />
            <Stat label="At par" value={String(link.atPar)} />
            <Stat label="No hints" value={String(link.noHints)} />
            <Stat
              label="Average"
              value={link.avgOverPar == null ? '—' : link.avgOverPar <= 0 ? 'par' : `+${link.avgOverPar.toFixed(1)}`}
              hint="moves over par"
            />
          </Grid>
        </View>
      )}
    </View>
  );
}

function Grid({ children, columns = 2 }: { children: ReactNode; columns?: 2 | 3 }) {
  return <View style={styles.grid}>{wrap(children, columns)}</View>;
}

/** Cells at a fixed share of the row, so the grid lines up like the web's auto-fit columns. */
function wrap(children: ReactNode, columns: number) {
  const items = (Array.isArray(children) ? children.flat() : [children]).filter(Boolean);
  return items.map((child, i) => (
    <View key={i} style={{ width: columns === 3 ? '30%' : '46%' }}>
      {child}
    </View>
  ));
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <View>
      <Text variant="mono" style={styles.label}>
        {label}
      </Text>
      <Text style={styles.value}>{value}</Text>
      {hint ? (
        <Text variant="muted" style={{ fontSize: 12, lineHeight: 16 }}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  h4: { fontSize: 13, letterSpacing: 0.6, textTransform: 'uppercase' },
  headRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 16 },
  label: { fontSize: 10, lineHeight: 14, letterSpacing: 0.8, textTransform: 'uppercase' },
  value: { fontFamily: Fonts.monoMedium, fontSize: 22, lineHeight: 28, marginTop: 2 },
  completion: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, borderWidth: Border.width, borderRadius: 3, paddingHorizontal: 10, paddingVertical: 6 },
});
