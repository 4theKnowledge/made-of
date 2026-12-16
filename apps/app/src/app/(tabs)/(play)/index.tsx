import { router, useFocusEffect } from 'expo-router';
import { Fragment, useCallback, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { ItemTile } from '@/components/item-tile';
import { Screen } from '@/components/screen';
import { refreshBanner } from '@/components/site-banner';
import { SearchField } from '@/components/search-field';
import { Text } from '@/components/text';
import { Border, Fonts, Spacing, TierFill, TileInk } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { type ItemCard } from '@/lib/api';
import { useIsAdmin } from '@/lib/admin';
import { deviceStore } from '@/lib/device-store';
import { useSession } from '@/lib/session';
import { useFetch } from '@/lib/use-fetch';
import { gameKey, localDayKey } from '@/screens/link/game';
import { takeHome } from '@/lib/home-prefetch';
import { useTutorialSeen } from '@/screens/combine/tutorial';
import { readDailyRecord } from '@/screens/combine/use-combine-run';
import { dailyNumber } from '../../../../../../packages/core/src/combine/daily-number';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "Thursday 10 December", in the player's local time. */
const longDate = (d: Date) => `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;

/** Whether today's Link is finished on this device (solved or given up). */
function readLinkDone(day: string): 'solved' | 'gave-up' | null {
  try {
    const raw = deviceStore.get(gameKey(day));
    const g = raw ? (JSON.parse(raw) as { done?: boolean; gaveUp?: boolean }) : null;
    return g?.done ? (g.gaveUp ? 'gave-up' : 'solved') : null;
  } catch {
    return null;
  }
}

/** " · 3-day streak" from 2 days on, else nothing: a 1-day streak is noise. */
function streakText(days: number | undefined): string {
  return days != null && days >= 2 ? ` · ${days}-day streak` : '';
}

/**
 * Play, the app's home (D15): a three-line header (date, name, tagline),
 * the search field (with a few starter items), then today's dailies, then the games. Compact grouped rows; the welcome cards carry the pitch.
 */
export default function PlayScreen() {
  // The player's local day, as the games pick it (T-0470).
  const day = localDayKey();
  // Everything Play shows, in one request (GET /api/home, T-0578): today's
  // Link (never its path), the Combine daily's host theme, status and list
  // size, the themes and the starter items.
  // The first load takes the answer the splash waited on (T-0673).
  const home = useFetch(() => takeHome(day), [day]);
  const h = home.data;
  // Until the Combine tutorial is seen (finished, exited or turned down in
  // the game), Play offers it as a row (T-0637). Re-read on each focus, so
  // coming back from the tutorial hides it.
  const [tutorialSeen] = useTutorialSeen(!!useSession().user);
  // Recipe match is a playtest (T-0818): admins only until it's decided.
  const isAdmin = useIsAdmin();

  // Re-read the local Link result each time Play comes back into view.
  const [linkDone, setLinkDone] = useState<ReturnType<typeof readLinkDone>>(null);
  // A render per focus, so the tutorial row's device flag is read again.
  const [, setFocusTick] = useState(0);
  useFocusEffect(
    useCallback(() => {
      setLinkDone(readLinkDone(day));
      setFocusTick((n) => n + 1);
    }, [day]),
  );

  const refresh = () => {
    home.retry();
    setLinkDone(readLinkDone(day));
    void refreshBanner();
  };
  const l = h?.link ?? null;
  const themeNames = h?.themes.map((t) => t.label).join(', ');
  // A signed-in player's result from any device, else this device's.
  const linkBadge = linkDone ?? (h?.linkResult ? (h.linkResult.gaveUp ? 'gave-up' : 'solved') : null);
  const coreSize = h?.combine.target ?? null;
  // The streak on each daily's line, from 2 days (T-0641); signed out, none.
  const linkStreak = streakText(h?.linkStreak?.current);
  const combineStreak = streakText(h?.combineStreak?.current);
  const combineDone = h?.combine.finished === true || !!readDailyRecord(day);

  return (
    <Screen onRefresh={refresh} refreshing={home.refreshing}>
      <View style={styles.header}>
        <Text variant="mono">{longDate(new Date())}</Text>
        <Text variant="title">Made Of</Text>
        <Text variant="muted">Discover what the universe is made of.</Text>
      </View>
      <SearchField
        // A fresh value per tap, so Explore focuses its field every time.
        onPress={() => router.navigate({ pathname: '/explore', params: { focus: String(Date.now()) } })}
      />

      <ExploreToday picks={h?.explore ?? []} />

      <NewThisWeek items={h?.newItems ?? []} />

      <Section label="Dailies">
        <Row
          title={`Daily Combine #${dailyNumber(day)}`}
          badge={combineDone ? 'Done' : undefined}
          done={combineDone ? 'won' : undefined}
          detail={
            combineDone
              ? `${coreSize ? `All ${coreSize} found` : 'List complete'} · back tomorrow${combineStreak}`
              : `${coreSize ? `Everything · find ${coreSize} things` : 'Everything theme'}${combineStreak}`
          }
          leading={<GlyphTile kind="combine" />}
          onPress={() => router.push({ pathname: '/combine', params: { mode: 'daily' } })}
        />
        <Row
          title={l ? `Daily Link #${l.number}` : 'Daily Link'}
          badge={linkBadge === 'solved' ? 'Solved' : linkBadge === 'gave-up' ? 'Played' : undefined}
          done={linkBadge === 'solved' ? 'won' : linkBadge === 'gave-up' ? 'played' : undefined}
          detail={
            linkBadge === 'solved' && h?.linkResult && !h.linkResult.gaveUp
              ? `Solved in ${h.linkResult.moves} ${h.linkResult.moves === 1 ? 'move' : 'moves'} · par ${h.linkResult.par}${linkStreak}`
              : linkBadge
                ? `Back tomorrow with a new puzzle${linkStreak}`
                : l
                  ? `${cap(l.start.name)} → ${l.goal.name} · par ${l.par}${linkStreak}`
                  : home.error
                    ? 'Couldn’t load today’s puzzle. Pull to retry.'
                    : 'Loading today’s puzzle…'
          }
          leading={
            l ? (
              <View style={styles.pair}>
                <ItemTile name={l.start.name} tier={l.start.tier} symbol={l.start.symbol} kind={l.start.kind} size="sm" />
                <View style={styles.pairBack}>
                  <ItemTile name={l.goal.name} tier={l.goal.tier} symbol={l.goal.symbol} kind={l.goal.kind} size="sm" />
                </View>
              </View>
            ) : (
              <GlyphTile kind="link" />
            )
          }
          onPress={l ? () => router.push('/link') : undefined}
        />
      </Section>

      <Section label="Games">
        <Row
          title="Combine"
          detail={themeNames ? `Endless: ${themeNames}` : 'Endless runs, high scores'}
          leading={<GlyphTile kind="combine" />}
          onPress={() => router.push({ pathname: '/combine', params: { mode: 'endless', theme: 'everything' } })}
        />
        {tutorialSeen === false ? (
          <Row
            title="How to play Combine"
            detail="A 2-minute guided tutorial"
            leading={<GlyphTile kind="learn" />}
            onPress={() => router.push({ pathname: '/combine', params: { mode: 'endless', theme: 'everything', tutorial: '1' } })}
          />
        ) : null}
        <Row
          title="Link"
          detail="Start to goal, with a par to beat"
          leading={<GlyphTile kind="link" />}
          onPress={() => router.push('/link')}
        />
        {isAdmin ? (
          <Row
            title="Recipe match"
            detail="Playtest · admins only"
            leading={<GlyphTile kind="combine" />}
            onPress={() => router.push('/match')}
          />
        ) : null}
      </Section>
    </Screen>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  const c = useTheme();
  const rows = (Array.isArray(children) ? children : [children]).filter(Boolean);
  return (
    <View style={{ gap: Spacing.two }}>
      <Text variant="mono" accessibilityRole="header" style={styles.sectionLabel}>
        {label}
      </Text>
      <View style={[styles.section, { borderColor: c.ink, backgroundColor: c.surface }]}>
        {rows.map((row, i) => (
          <Fragment key={i}>
            {i > 0 ? <View style={[styles.separator, { backgroundColor: c.line }]} /> : null}
            {row}
          </Fragment>
        ))}
      </View>
    </View>
  );
}

/** One grouped row: leading visual, title (and badge), one detail line, chevron. */
function Row({
  title,
  detail,
  leading,
  badge,
  done,
  onPress,
  soon,
}: {
  title: string;
  detail: string;
  leading: ReactNode;
  badge?: string;
  /**
   * A finished daily (T-0710): `won` tints the row green with a check where
   * the chevron was, and no badge (T-0786); `played` (gave up) a quiet tint
   * and its badge.
   */
  done?: 'won' | 'played';
  onPress?: () => void;
  /** Not built in the app yet: shown, but not tappable. */
  soon?: boolean;
}) {
  const c = useTheme();
  const enabled = !!onPress && !soon;
  return (
    <Pressable
      onPress={onPress}
      disabled={!enabled}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${detail}${badge ? `. ${badge}` : ''}${soon ? '. Coming next' : ''}`}
      accessibilityState={{ disabled: !enabled }}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? c.soft : done === 'won' ? `${c.good}24` : done === 'played' ? c.soft : 'transparent' },
      ]}>
      <View style={[styles.leading, soon && { opacity: 0.6 }]}>{leading}</View>
      <View style={styles.rowText}>
        <View style={styles.titleLine}>
          <Text numberOfLines={1} style={[styles.title, { color: soon ? c.muted : c.ink }]}>
            {title}
          </Text>
          {/* A won daily's check says it (T-0786); the badge stays in the label. */}
          {badge && done !== 'won' ? (
            <Text
              variant="mono"
              style={[
                styles.badge,
                done === 'played'
                    ? { color: c.muted, borderColor: c.line }
                    : { color: c.good, borderColor: c.good },
              ]}>
              {badge}
            </Text>
          ) : null}
        </View>
        <Text variant="muted" numberOfLines={1}>
          {detail}
        </Text>
      </View>
      {soon ? (
        <Text variant="mono" style={styles.soon}>
          Soon
        </Text>
      ) : done === 'won' ? (
        <View style={[styles.check, { backgroundColor: c.good }]} aria-hidden>
          <Svg width={16} height={16} viewBox="0 0 16 16">
            <Path d="M3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke={c.bg} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        </View>
      ) : (
        <Text style={[styles.chevron, { color: c.muted }]}>›</Text>
      )}
    </Pressable>
  );
}

/** A tier-coloured tile with a small drawn mark, for game rows. */
function GlyphTile({ kind }: { kind: 'link' | 'combine' | 'learn' }) {
  if (kind === 'learn') {
    // The hint helper's lightbulb (24-unit strokes).
    return (
      <View style={[styles.glyph, { backgroundColor: TierFill.N }]}>
        <Svg width={24} height={24} viewBox="0 0 24 24" aria-hidden fill="none" stroke={TileInk} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          <Path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z" />
        </Svg>
      </View>
    );
  }
  return (
    <View style={[styles.glyph, { backgroundColor: kind === 'link' ? TierFill.C : TierFill.F }]}>
      <Svg width={26} height={26} viewBox="0 0 32 32" aria-hidden>
        {kind === 'link' ? (
          <>
            <Circle cx={8} cy={22} r={4.5} fill="none" stroke={TileInk} strokeWidth={2.5} />
            <Circle cx={24} cy={10} r={4.5} fill="none" stroke={TileInk} strokeWidth={2.5} />
            <Path d="M11.5 19 20.5 13" stroke={TileInk} strokeWidth={2.5} strokeLinecap="round" />
          </>
        ) : (
          <>
            <Rect x={3} y={9} width={11} height={11} rx={2} fill="none" stroke={TileInk} strokeWidth={2.5} />
            <Rect x={18} y={9} width={11} height={11} rx={2} fill="none" stroke={TileInk} strokeWidth={2.5} />
            <Path d="M16 24v5M13.5 26.5h5" stroke={TileInk} strokeWidth={2.5} strokeLinecap="round" />
          </>
        )}
      </Svg>
    </View>
  );
}

/**
 * Explore today (T-0709): the day's suggested item, the same for everyone,
 * with its one-line fact. Tap opens the item; "Suggest a different item"
 * steps through the day's few extra picks and back round (T-0710). Older
 * servers send no picks.
 */
/**
 * New this week (T-0795): items that went live in the last 7 days, newest
 * first (the server's `newItems`, at most 6). A row of tiles that scrolls
 * sideways; each opens its item page. Hidden when nothing is new.
 */
function NewThisWeek({ items }: { items: ItemCard[] }) {
  const c = useTheme();
  if (items.length === 0) return null;
  return (
    <View style={{ gap: Spacing.two }}>
      <Text variant="mono" accessibilityRole="header" style={styles.sectionLabel}>
        New this week
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.newRow}>
        {items.map((it) => (
          <Pressable
            key={it.code}
            onPress={() => router.push({ pathname: '/item/[code]', params: { code: it.code } })}
            accessibilityRole="link"
            accessibilityLabel={`Open ${it.name}, new`}
            style={({ pressed }) => [styles.newCard, { borderColor: c.line, backgroundColor: pressed ? c.soft : c.surface }]}>
            <ItemTile name={it.name} tier={it.tier} symbol={it.symbol} kind={it.kind} size="sm" />
            <Text numberOfLines={2} style={styles.newName}>
              {cap(it.name)}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

function ExploreToday({ picks }: { picks: (ItemCard & { fact: string })[] }) {
  const c = useTheme();
  const [i, setI] = useState(0);
  if (picks.length === 0) return null;
  const it = picks[i % picks.length];
  const open = () => router.push({ pathname: '/item/[code]', params: { code: it.code } });
  return (
    <View style={{ gap: Spacing.two }}>
      <Text variant="mono" accessibilityRole="header" style={styles.sectionLabel}>
        {i % picks.length === 0 ? 'Explore today' : 'Explore'}
      </Text>
      <View style={[styles.section, { borderColor: c.ink, backgroundColor: c.surface }]}>
        <Pressable
          onPress={open}
          accessibilityRole="link"
          accessibilityLabel={`Explore ${it.name}`}
          accessibilityHint={it.fact}
          style={({ pressed }) => [styles.explore, pressed && { backgroundColor: c.soft }]}>
          <ItemTile name={it.name} tier={it.tier} symbol={it.symbol} kind={it.kind} size="sm" />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.exploreName}>{cap(it.name)}</Text>
            <Text variant="muted" numberOfLines={2} style={{ fontSize: 14, lineHeight: 19 }}>
              {it.fact}
            </Text>
          </View>
          <Text style={[styles.chevron, { color: c.muted }]}>›</Text>
        </Pressable>
        {picks.length > 1 && (
          <>
            <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.line }} />
            <Pressable
              onPress={() => setI((n) => n + 1)}
              accessibilityRole="button"
              accessibilityLabel="Suggest a different item"
              style={({ pressed }) => [styles.another, pressed && { backgroundColor: c.soft }]}>
              <Text style={{ fontFamily: Fonts.bold, fontSize: 14, color: c.accent }}>Suggest a different item</Text>
            </Pressable>
          </>
        )}
      </View>
    </View>
  );
}

/** A row of small item chips that open those item pages directly. */

const styles = StyleSheet.create({
  header: { gap: 2 },
  explore: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 16 },
  exploreName: { fontFamily: Fonts.bold, fontSize: 16, lineHeight: 21 },
  another: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  sectionLabel: { fontSize: 11, letterSpacing: 1, textTransform: 'uppercase', paddingHorizontal: 4 },
  newRow: { gap: Spacing.two, paddingHorizontal: 2 },
  newCard: { width: 96, alignItems: 'center', gap: 6, paddingVertical: 10, paddingHorizontal: 6, borderWidth: 1, borderRadius: Border.radius * 2 },
  newName: { fontFamily: Fonts.medium, fontSize: 13, lineHeight: 16, textAlign: 'center' },
  section: { borderWidth: Border.width, borderRadius: Border.radius * 2, overflow: 'hidden' },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: 16 + 72 + 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 68, paddingVertical: 10, paddingHorizontal: 16 },
  leading: { width: 72, alignItems: 'flex-start', justifyContent: 'center' },
  pair: { width: 72, height: 48 },
  pairBack: { position: 'absolute', left: 28, top: 4 },
  glyph: {
    width: 44,
    height: 44,
    borderWidth: Border.width,
    borderColor: TileInk,
    borderRadius: Border.radius,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: `2px 2px 0 ${TileInk}`,
  },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontFamily: Fonts.bold, fontSize: 16, lineHeight: 21, flexShrink: 1 },
  badge: { fontSize: 11, lineHeight: 16, borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, overflow: 'hidden' },
  check: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  soon: { fontSize: 10, letterSpacing: 0.5, textTransform: 'uppercase' },
  chevron: { fontSize: 26, lineHeight: 28 },
});
