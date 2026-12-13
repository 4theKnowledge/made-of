import { View } from 'react-native';

import { RowGroup, ScoreRow } from '@/components/score-parts';
import { Text } from '@/components/text';
import type { CombineLeaderboardRow, LinkLeaderboardRow } from '@/lib/api';

import { formatDuration } from './days';

export const thousands = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const plural = (n: number, one: string) => `${one}${n === 1 ? '' : 's'}`;

/** A stats-line part, joined with " · " into the row's one short line. */
const join = (parts: (string | null)[]) => parts.filter(Boolean).join(' · ');

function Empty() {
  return <Text variant="muted">No finishes yet for this day.</Text>;
}

/** Combine daily (design A, T-0706): points on the right; turns, found, bonus ★ and time under the handle. */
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
      <RowGroup>
        {rows.map((r, i) => {
          const full = manifestSize != null && r.manifestFound >= manifestSize;
          const sub = join([
            `${r.turns} ${plural(r.turns, 'turn')}`,
            full ? null : `${r.manifestFound}${manifestSize != null ? `/${manifestSize}` : ''} found`,
            r.bonusSize > 0 ? `${r.bonusFound}/${r.bonusSize} ★` : null,
            r.durationMs != null ? formatDuration(r.durationMs) : null,
          ]);
          const isMe = me != null && r.handle === me;
          return (
            <ScoreRow
              key={`${i}-${r.handle ?? 'anon'}`}
              first={i === 0}
              lead={String(i + 1)}
              title={r.handle ?? '—'}
              badge={isMe ? 'You' : undefined}
              me={isMe}
              sub={sub}
              value={thousands(r.score)}
            />
          );
        })}
      </RowGroup>
    </View>
  );
}

/** Link daily (design A, T-0706): moves on the right; against par, hints and time under the handle. */
export function LinkRows({ rows, me }: { rows: LinkLeaderboardRow[]; me?: string | null }) {
  if (rows.length === 0) return <Empty />;
  return (
    <View accessibilityRole="list" accessibilityLabel="Leaderboard">
      <RowGroup>
        {rows.map((r, i) => {
          const over = r.moves - r.par;
          const isMe = me != null && r.handle === me;
          return (
            <ScoreRow
              key={`${i}-${r.handle ?? 'anon'}`}
              first={i === 0}
              lead={String(i + 1)}
              title={r.handle ?? '—'}
              badge={isMe ? 'You' : undefined}
              me={isMe}
              sub={join([over <= 0 ? 'par' : `+${over} over par`, `${r.hints} ${plural(r.hints, 'hint')}`, r.durationMs != null ? formatDuration(r.durationMs) : null])}
              value={`${r.moves} ${plural(r.moves, 'move')}`}
            />
          );
        })}
      </RowGroup>
    </View>
  );
}
