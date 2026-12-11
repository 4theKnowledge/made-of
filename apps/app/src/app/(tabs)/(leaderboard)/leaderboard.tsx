import { useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Card } from '@/components/card';
import { LoadState } from '@/components/load-state';
import { Screen } from '@/components/screen';
import { refreshBanner, SiteBanner } from '@/components/site-banner';
import { Segmented } from '@/components/segmented';
import { Text } from '@/components/text';
import { Fonts } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, type CombineLeaderboard, type LinkLeaderboard } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useFetch } from '@/lib/use-fetch';
import { chipLabel, lastDays, localDayKey } from '@/screens/leaderboard/days';
import { CombineRows, LinkRows } from '@/screens/leaderboard/rows';

type Game = 'combine' | 'link';
type Board = { game: 'combine'; data: CombineLeaderboard } | { game: 'link'; data: LinkLeaderboard };

const GAMES = [
  { value: 'combine', label: 'Combine Daily' },
  { value: 'link', label: 'Link Daily' },
] as const;

/**
 * The web's /leaderboard (D12): the page head, then one panel with the game
 * switch, the day and its target, seven day chips ending today (the
 * player's local date) and the ranked rows. Read-only and public.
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
      <SiteBanner />
      <View style={styles.head}>
        <Text variant="kicker">Leaderboard</Text>
        <Text variant="title">Who’s on top.</Text>
        <Text variant="muted" style={styles.lede}>
          Today’s best players in the daily puzzles. Combine: fewest turns to find the list. Link: fewest moves from
          start to goal.
        </Text>
      </View>

      <Card style={styles.panel}>
        <View style={[styles.games, { borderBottomColor: c.line }]}>
          <Segmented options={GAMES} value={game} onChange={setGame} label="Pick a game" />
        </View>

        <Text variant="mono" style={styles.sub}>
          {day}
          {target != null && (game === 'combine' ? ` · find ${target}` : ` · par ${target}`)}
        </Text>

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

        {shown?.game === 'combine' ? (
          <CombineRows rows={shown.data.rows} manifestSize={target} me={me} />
        ) : shown?.game === 'link' ? (
          <LinkRows rows={shown.data.rows} me={me} />
        ) : (
          <LoadState {...board} />
        )}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { gap: 10 },
  lede: { fontSize: 16, lineHeight: 24 },
  panel: { padding: 16, gap: 12 },
  games: { paddingBottom: 12, borderBottomWidth: 1 },
  sub: { fontSize: 12, lineHeight: 16 },
  days: { gap: 6, paddingVertical: 2 },
  day: { borderWidth: 1.5, borderRadius: 999, paddingHorizontal: 14, minHeight: 36, justifyContent: 'center' },
  dayLabel: { fontFamily: Fonts.monoMedium, fontSize: 12, lineHeight: 16 },
});
