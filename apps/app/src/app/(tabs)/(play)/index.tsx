import { router, useFocusEffect } from 'expo-router';
import { Fragment, useCallback, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { ItemTile } from '@/components/item-tile';
import { Screen } from '@/components/screen';
import { refreshBanner, SiteBanner } from '@/components/site-banner';
import { SearchField } from '@/components/search-field';
import { Text } from '@/components/text';
import { Border, Fonts, Spacing, TierFill, TileInk } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { api, type SearchResult } from '@/lib/api';
import { deviceStore } from '@/lib/device-store';
import { useFetch } from '@/lib/use-fetch';
import { linkApi } from '@/screens/link/api';
import { gameKey, localDayKey } from '@/screens/link/game';
import { readDailyRecord } from '@/screens/combine/use-combine-run';
import { combineApi } from '@/screens/play/combine';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const STARTERS = ['bread', 'glass', 'smartphone'];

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

/**
 * Play, the app's home (D15): a three-line header (date, name, tagline),
 * the search field (with a few starter items), then today's dailies, then the games. Compact grouped rows; the welcome cards carry the pitch.
 */
export default function PlayScreen() {
  // The player's local day, as the games pick it (T-0470).
  const day = localDayKey();
  const link = useFetch(() => linkApi.daily(day), [day]);
  const themes = useFetch(() => combineApi.themes(), []);
  // Signed out this is null: only the device knows a guest's finish.
  const combineDone = useFetch(() => combineApi.dailyStatus(day), [day]);
  // How many core items today's Combine daily asks for, once anyone has played it.
  const board = useFetch(() => api.combineLeaderboard(day), [day]);
  const coreSize = board.data?.rows[0]?.manifestSize ?? null;
  // A few things to open straight away. Item codes are opaque, so they're
  // looked up by name; one that isn't found is just left out.
  const starters = useFetch(
    () =>
      Promise.all(
        STARTERS.map((name) =>
          api.search(name).then((r) => r.find((x) => x.name.toLowerCase() === name) ?? null, () => null),
        ),
      ).then((r) => r.filter((x): x is SearchResult => x != null)),
    [],
  );

  // Re-read the local Link result each time Play comes back into view.
  const [linkDone, setLinkDone] = useState<ReturnType<typeof readLinkDone>>(null);
  useFocusEffect(
    useCallback(() => {
      setLinkDone(readLinkDone(day));
    }, [day]),
  );

  const refresh = () => {
    link.retry();
    themes.retry();
    combineDone.retry();
    board.retry();
    setLinkDone(readLinkDone(day));
    void refreshBanner();
  };
  const l = link.data;
  const themeNames = themes.data?.map((t) => t.label).join(', ');

  return (
    <Screen onRefresh={refresh} refreshing={link.refreshing}>
      <SiteBanner />
      <View style={styles.header}>
        <Text variant="mono">{longDate(new Date())}</Text>
        <Text variant="title">Made Of</Text>
        <Text variant="muted">Everything is made of something.</Text>
      </View>
      <View style={{ gap: Spacing.three }}>
        <SearchField
          // A fresh value per tap, so Explore focuses its field every time.
          onPress={() => router.navigate({ pathname: '/explore', params: { focus: String(Date.now()) } })}
        />
        <Starters items={starters.data ?? []} />
      </View>

      <Section label="Dailies">
        <Row
          title={l ? `Daily Link #${l.number}` : 'Daily Link'}
          badge={linkDone === 'solved' ? 'Solved' : linkDone === 'gave-up' ? 'Played' : undefined}
          detail={
            l ? `${cap(l.start.name)} → ${l.goal.name} · par ${l.par}` : link.error ? 'Couldn’t load today’s puzzle. Pull to retry.' : 'Loading today’s puzzle…'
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
        <Row
          title="Daily Combine"
          badge={combineDone.data === true || readDailyRecord(day) ? 'Done' : undefined}
          detail={coreSize ? `Everything · find ${coreSize} things` : 'Everything theme'}
          leading={<GlyphTile kind="combine" />}
          onPress={() => router.push({ pathname: '/combine', params: { mode: 'daily' } })}
        />
      </Section>

      <Section label="Games">
        <Row
          title="Link"
          detail="Start to goal, with a par to beat"
          leading={<GlyphTile kind="link" />}
          onPress={() => router.push('/link')}
        />
        <Row
          title="Combine"
          detail={themeNames ? `Endless: ${themeNames}` : 'Endless runs, high scores'}
          leading={<GlyphTile kind="combine" />}
          onPress={() => router.push({ pathname: '/combine', params: { mode: 'endless', theme: 'everything' } })}
        />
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
  onPress,
  soon,
}: {
  title: string;
  detail: string;
  leading: ReactNode;
  badge?: string;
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
      style={({ pressed }) => [styles.row, { backgroundColor: pressed ? c.soft : 'transparent' }]}>
      <View style={[styles.leading, soon && { opacity: 0.6 }]}>{leading}</View>
      <View style={styles.rowText}>
        <View style={styles.titleLine}>
          <Text numberOfLines={1} style={[styles.title, { color: soon ? c.muted : c.ink }]}>
            {title}
          </Text>
          {badge ? (
            <Text variant="mono" style={[styles.badge, { color: c.good, borderColor: c.good }]}>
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
      ) : (
        <Text style={[styles.chevron, { color: c.muted }]}>›</Text>
      )}
    </Pressable>
  );
}

/** A tier-coloured tile with a small drawn mark, for game rows. */
function GlyphTile({ kind }: { kind: 'link' | 'combine' }) {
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

/** A row of small item chips that open those item pages directly. */
function Starters({ items }: { items: SearchResult[] }) {
  const c = useTheme();
  if (items.length === 0) return null;
  return (
    <View style={styles.starters}>
      {items.map((it) => (
        <Pressable
          key={it.code}
          onPress={() => router.push({ pathname: '/item/[code]', params: { code: it.code } })}
          accessibilityRole="link"
          accessibilityLabel={`Open ${it.name}`}
          style={({ pressed }) => [styles.starter, { borderColor: c.line, backgroundColor: pressed ? c.soft : c.surface }]}>
          <View style={[styles.dot, { backgroundColor: TierFill[it.tier] }]} />
          <Text style={{ fontFamily: Fonts.medium, fontSize: 14 }}>{cap(it.name)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { gap: 2 },
  starters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  starter: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, minHeight: 36 },
  dot: { width: 12, height: 12, borderRadius: 3, borderWidth: 1, borderColor: TileInk },
  sectionLabel: { fontSize: 11, letterSpacing: 1, textTransform: 'uppercase', paddingHorizontal: 4 },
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
  badge: { fontSize: 10, lineHeight: 14, borderWidth: 1, borderRadius: 999, paddingHorizontal: 6, overflow: 'hidden' },
  soon: { fontSize: 10, letterSpacing: 0.5, textTransform: 'uppercase' },
  chevron: { fontSize: 26, lineHeight: 28 },
});
