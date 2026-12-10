import { Fragment, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { Fonts } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { CombineLeaderboardRow, LinkLeaderboardRow } from '@/lib/api';

import { formatDuration } from './days';

const thousands = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const plural = (n: number, one: string) => `${one}${n === 1 ? '' : 's'}`;

/**
 * The web's phone layout for a leaderboard row (`.lb-card`): rank, handle
 * and headline number on top, the stats line under it. Handles are the
 * only identity the API returns.
 */
function RowCard({
  rank,
  handle,
  headline,
  stats,
  last,
  me,
}: {
  rank: number;
  handle: string | null;
  headline: string;
  stats: ReactNode[];
  last: boolean;
  /** The signed-in player's own row: tinted, with a "You" badge, as on the web. */
  me?: boolean;
}) {
  const c = useTheme();
  return (
    <View
      accessible
      style={[
        styles.card,
        { borderBottomColor: c.line, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth * 2 },
        me && { backgroundColor: `${c.accent}1A`, borderRadius: 4, borderBottomColor: 'transparent', paddingHorizontal: 6 },
      ]}>
      <View style={styles.top}>
        <Text style={[styles.rank, { color: c.muted }]}>#{rank}</Text>
        <Text numberOfLines={1} style={[styles.handle, { color: handle ? c.ink : c.muted }, me && { fontFamily: Fonts.heavy }]}>
          {handle ?? '—'}
        </Text>
        {me && (
          <Text accessibilityLabel="This is you" style={[styles.you, { backgroundColor: c.ink, color: c.surface }]}>
            You
          </Text>
        )}
        <Text style={[styles.headline, { color: c.muted }]}>{headline}</Text>
      </View>
      <View style={styles.stats}>
        {stats.map((s, i) => (
          <Fragment key={i}>
            {i > 0 && <Text style={[styles.stat, { color: c.line }]}>·</Text>}
            {s}
          </Fragment>
        ))}
      </View>
    </View>
  );
}

/** A stats-line part: `bold` in ink, the rest muted, like `<b>` in the web's card. */
function Stat({ bold, rest }: { bold?: string; rest?: string }) {
  const c = useTheme();
  return (
    <Text style={[styles.stat, { color: c.muted }]}>
      {bold != null && <Text style={[styles.bold, { color: c.ink }]}>{bold}</Text>}
      {rest}
    </Text>
  );
}

function Time({ ms }: { ms: number | null }) {
  return ms != null ? <Stat bold={formatDuration(ms)} /> : <Stat rest="—" />;
}

function Empty() {
  return <Text variant="muted">No finishes yet for this day.</Text>;
}

/** Combine daily: core found / size, bonus ★, turns, time; points on top. */
export function CombineRows({
  rows,
  manifestSize,
  me,
}: {
  rows: CombineLeaderboardRow[];
  manifestSize: number | null;
  /** The signed-in player's handle, to mark their row. */
  me?: string | null;
}) {
  if (rows.length === 0) return <Empty />;
  return (
    <View accessibilityRole="list" accessibilityLabel="Leaderboard">
      {rows.map((r, i) => {
        const stats: ReactNode[] = [
          <Stat key="found" bold={String(r.manifestFound)} rest={`${manifestSize != null ? `/${manifestSize}` : ''} found`} />,
        ];
        if (r.bonusSize > 0) {
          const all = r.bonusFound >= r.bonusSize;
          stats.push(
            <Text
              key="bonus"
              accessibilityLabel={`${r.bonusFound} of ${r.bonusSize} bonus items found`}
              style={styles.stat}>
              <BonusText found={r.bonusFound} size={r.bonusSize} all={all} />
            </Text>,
          );
        }
        stats.push(<Stat key="turns" bold={String(r.turns)} rest={` ${plural(r.turns, 'turn')}`} />);
        stats.push(<Time key="time" ms={r.durationMs} />);
        return (
          <RowCard
            key={`${i}-${r.handle ?? 'anon'}`}
            rank={i + 1}
            handle={r.handle}
            me={me != null && r.handle === me}
            headline={`${thousands(r.score)} pts`}
            stats={stats}
            last={i === rows.length - 1}
          />
        );
      })}
    </View>
  );
}

/** `found/size ★`; a full sweep turns the whole stat ink, as on the web. */
function BonusText({ found, size, all }: { found: number; size: number; all: boolean }) {
  const c = useTheme();
  const rest = all ? c.ink : c.muted;
  return (
    <>
      <Text style={[styles.bold, { color: c.ink, fontFamily: all ? Fonts.monoMedium : Fonts.mono }]}>{found}</Text>
      <Text style={[styles.stat, { color: rest }]}>/{size} ★</Text>
    </>
  );
}

/** Link daily: moves on top; against par, hints, time under it. */
export function LinkRows({ rows, me }: { rows: LinkLeaderboardRow[]; me?: string | null }) {
  if (rows.length === 0) return <Empty />;
  return (
    <View accessibilityRole="list" accessibilityLabel="Leaderboard">
      {rows.map((r, i) => {
        const over = r.moves - r.par;
        return (
          <RowCard
            key={`${i}-${r.handle ?? 'anon'}`}
            rank={i + 1}
            handle={r.handle}
            me={me != null && r.handle === me}
            headline={`${r.moves} ${plural(r.moves, 'move')}`}
            stats={[
              <Stat key="par" bold={over <= 0 ? 'par' : `+${over}`} rest={` (par ${r.par})`} />,
              <Stat key="hints" bold={String(r.hints)} rest={` ${plural(r.hints, 'hint')}`} />,
              <Time key="time" ms={r.durationMs} />,
            ]}
            last={i === rows.length - 1}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { paddingVertical: 10, paddingHorizontal: 4, gap: 4 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0 },
  rank: { fontFamily: Fonts.monoMedium, fontSize: 13, lineHeight: 18, minWidth: 30 },
  you: { fontFamily: Fonts.monoMedium, fontSize: 10, lineHeight: 14, letterSpacing: 0.4, textTransform: 'uppercase', paddingHorizontal: 6, borderRadius: 3, overflow: 'hidden' },
  handle: { flexShrink: 1, fontFamily: Fonts.bold, fontSize: 15, lineHeight: 20 },
  headline: { marginLeft: 'auto', fontFamily: Fonts.mono, fontSize: 12, lineHeight: 16 },
  stats: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, paddingLeft: 38 },
  stat: { fontFamily: Fonts.mono, fontSize: 12, lineHeight: 16 },
  bold: { fontFamily: Fonts.monoMedium, fontSize: 12, lineHeight: 16 },
});
