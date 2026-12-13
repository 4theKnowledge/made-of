import { useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Card } from '@/components/card';
import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { refreshBanner } from '@/components/site-banner';
import { SectionTitle } from '@/components/score-parts';
import { Segmented } from '@/components/segmented';
import { Text } from '@/components/text';
import { Fonts } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, type CombineLeaderboard, type LinkLeaderboard } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useFetch } from '@/lib/use-fetch';
import { chipLabel, lastDays, localDayKey } from '@/screens/leaderboard/days';
import { CombineRows, LinkRows, thousands } from '@/screens/leaderboard/rows';

type Game = 'combine' | 'link';
type Board = { game: 'combine'; data: CombineLeaderboard } | { game: 'link'; data: LinkLeaderboard };

const GAMES = [
  { value: 'combine', label: 'Combine Daily' },
  { value: 'link', label: 'Link Daily' },
] as const;

/**
 * The web's /leaderboard (D12), design A (T-0706): the page head, the game
 * switch and seven day chips ending today (the player's local date), the
 * player's own rank when they're on the board, then the day and its target
 * over roomy ranked rows. Read-only and public.
 *
 * `?game=link|combine` opens that view, like the web's `/leaderboard?game=link`
 * (T-0473): e.g. Link's result card navigates here with
 * `{ game: 'link', t: String(Date.now()) }`. A fresh `t` per tap re-applies
 * the param even when the player switched views since.
 */
export default function LeaderboardScreen() {
  const c = useTheme();
  const me = useSession().user?.handle ?? null;
  const params = useLocalSearchParams<{ game?: string; t?: string }>();
  const asked: Game = params.game === 'link' ? 'link' : 'combine';
  const paramKey = `${params.game ?? ''}#${params.t ?? ''}`;
  // The player's own pick holds until the params change.
  const [choice, setChoice] = useState<{ paramKey: string; game: Game } | null>(null);
  const game = choice?.paramKey === paramKey ? choice.game : asked;
  const setGame = (g: Game) => setChoice({ paramKey, game: g });
  const today = localDayKey();
  const days = lastDays(today);
  // null follows "today", so the board rolls over at local midnight.
  const [picked, setPicked] = useState<string | null>(null);
  const day = picked != null && days.includes(picked) ? picked : today;

  // Visited boards are kept, so flipping games and days is instant, as on
  // the web; pull-to-refresh drops the shown one and refetches it.
  const cache = useRef(new Map<string, Board>());
  const key = `${game}:${day}`;
  const board = useFetch<Board>(() => {
    const hit = cache.current.get(key);
    if (hit) return Promise.resolve(hit);
    const load: Promise<Board> =
      game === 'link'
        ? api.linkLeaderboard(day).then((data) => ({ game: 'link', data }))
        : api.combineLeaderboard(day).then((data) => ({ game: 'combine', data }));
    return load.then((b) => {
      cache.current.set(key, b);
      return b;
    });
  }, [key]);
  // The days' targets (GET /api/leaderboard, T-0578).
  const meta = useFetch(() => api.leaderboard(), []);
  const refresh = () => {
    cache.current.delete(key);
    board.retry();
    meta.retry();
    void refreshBanner();
  };

  const shown = board.data?.game === game ? board.data : null;
  // Each day's target, as the web's page load reads it (GET /api/leaderboard,
  // T-0578): the Combine list size from the schedule, Link's par. Until it
  // loads, or for a day it doesn't cover, the size the day's runs recorded.
  const planned = meta.data?.days?.find((d) => d.day === day);
  const target =
    shown?.game === 'combine'
      ? (planned?.combineTarget ?? shown.data.rows.find((r) => r.manifestSize > 0)?.manifestSize ?? null)
      : shown?.game === 'link'
        ? (planned?.linkPar ?? shown.data.rows[0]?.par ?? null)
        : null;

  return (
    <Screen onRefresh={refresh} refreshing={board.refreshing}>
      <View style={styles.head}>
        <Text variant="kicker">Leaderboard</Text>
        <Text variant="title">Who’s on top.</Text>
      </View>

      <View style={styles.controls}>
        <Segmented options={GAMES} value={game} onChange={setGame} label="Pick a game" />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          accessibilityRole="tablist"
          accessibilityLabel="Pick a day"
          contentContainerStyle={styles.days}>
          {days.map((d) => {
            const on = d === day;
            const isToday = d === today;
            return (
              <Pressable
                key={d}
                onPress={() => setPicked(isToday ? null : d)}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                accessibilityLabel={isToday ? `Today, ${d}` : d}
                style={({ pressed }) => [
                  styles.day,
                  {
                    borderColor: isToday ? c.accent : c.ink,
                    backgroundColor: on ? c.selected : pressed ? c.soft : c.surface,
                  },
                ]}>
                <Text style={[styles.dayLabel, { color: on ? c.onSelected : c.ink }]}>{chipLabel(d, isToday)}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
        <Text variant="muted">
          {game === 'combine' ? 'Fewest turns to find the whole list.' : 'Fewest moves from start to goal.'}
        </Text>
      </View>

      {shown && <YourRank board={shown} me={me} />}

      <View style={styles.list}>
        <SectionTitle
          title={`${day === today ? 'Today' : chipLabel(day, false)}${target != null ? (game === 'combine' ? ` · find ${target}` : ` · par ${target}`) : ''}`}
          right={shown ? `${shown.data.rows.length} ${shown.data.rows.length === 1 ? 'player' : 'players'}` : undefined}
        />
        {shown?.game === 'combine' ? (
          <CombineRows rows={shown.data.rows} manifestSize={target} me={me} />
        ) : shown?.game === 'link' ? (
          <LinkRows rows={shown.data.rows} me={me} />
        ) : (
          <LoadState {...board} />
        )}
      </View>
    </Screen>
  );
}

/** The signed-in player's place on this board, when they're on it (T-0706). */
function YourRank({ board, me }: { board: Board; me: string | null }) {
  const c = useTheme();
  if (!me) return null;
  const rows = board.data.rows as { handle: string | null }[];
  const i = rows.findIndex((r) => r.handle === me);
  if (i < 0) return null;
  let line: string;
  if (board.game === 'combine') {
    const r = board.data.rows[i];
    const gap = board.data.rows[0].score - r.score;
    line = [`${thousands(r.score)} points`, `${r.turns} ${r.turns === 1 ? 'turn' : 'turns'}`, i > 0 ? `${thousands(gap)} behind #1` : 'top of the board'].join(' · ');
  } else {
    const r = board.data.rows[i];
    const over = r.moves - r.par;
    line = [`${r.moves} ${r.moves === 1 ? 'move' : 'moves'}`, over <= 0 ? 'par' : `+${over} over par`, i > 0 ? null : 'top of the board'].filter(Boolean).join(' · ');
  }
  return (
    <Card style={styles.mine} accessible accessibilityLabel={`You are number ${i + 1}. ${line}`}>
      <Text style={[styles.mineRank, { color: c.accent }]}>#{i + 1}</Text>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.mineTitle}>You, this day</Text>
        <Text variant="muted" style={{ fontSize: 14, lineHeight: 18 }}>
          {line}
        </Text>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { gap: 10 },
  controls: { gap: 12 },
  days: { gap: 6, paddingVertical: 2 },
  day: { borderWidth: 1.5, borderRadius: 999, paddingHorizontal: 14, minHeight: 36, justifyContent: 'center' },
  dayLabel: { fontFamily: Fonts.monoMedium, fontSize: 12, lineHeight: 16 },
  mine: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14, paddingHorizontal: 16 },
  mineRank: { fontFamily: Fonts.monoMedium, fontSize: 30, lineHeight: 36 },
  mineTitle: { fontFamily: Fonts.bold, fontSize: 16, lineHeight: 22 },
  list: { gap: 10 },
});
