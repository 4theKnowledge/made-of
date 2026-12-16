import { MenuView, type MenuAction } from '@expo/ui/community/menu';
import { useEffect, useRef, useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';

import { NowPlayingHeaderChip } from '@/components/now-playing-bar';
import { Text } from '@/components/text';
import { Fonts, type Palette } from '@/constants/theme';
import { deviceStore } from '@/lib/device-store';
import { useSetting, useSettings } from '@/lib/settings';

import type { SFSymbol } from 'sf-symbols-typescript';

import type { CombineTheme, CombineView } from './api';
import { MISSIONS_PER_LEVEL, shortDay, START_LIVES } from './format';
import { openLookSheet } from './look';
import { openSoundSheet } from './sound';
import { Spot } from './spot';

/**
 * Combine's top row in the native stack header (D20, a trial): the mode as
 * a drop-down title, then the game switch and More on the right. Menus are
 * the platform's own (SwiftUI Menu on iOS, Compose DropdownMenu on Android,
 * via @expo/ui's MenuView). The web build is a test harness and MenuView
 * doesn't fire there, so it opens the old sheets instead, as does the
 * tutorial, whose lessons walk through the More sheet.
 */
const NATIVE_MENUS = Platform.OS !== 'web';

function Chevron({ color }: { color: string }) {
  return (
    <Svg width={14} height={14} viewBox="0 0 24 24" aria-hidden>
      <Path d="M6 9l6 6 6-6" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function modeLabel(view: CombineView | null, mode: string, inTutorial = false) {
  if (inTutorial || view?.mode === 'tutorial') return 'Tutorial';
  if (mode === 'daily') return view?.daily ? `Daily · ${shortDay(view.daily)}` : 'Daily';
  return 'Endless';
}

/** The shown number runs up to a new value (about 400ms), unless motion is reduced. */
function useCountUp(value: number, reduceMotion: boolean): number {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    from.current = value;
    if (reduceMotion || start === value) {
      setShown(value);
      return;
    }
    const t0 = Date.now();
    let raf = 0;
    const tick = () => {
      const k = Math.min(1, (Date.now() - t0) / 400);
      setShown(Math.round(start + (value - start) * (1 - (1 - k) * (1 - k))));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, reduceMotion]);
  return shown;
}

/** The title's second line: score and best, or the daily's turns and finds (D20). */
function ScoreLine({ view, best, colors }: { view: CombineView; best: number; colors: Palette }) {
  const reduceMotion = useReducedMotion();
  const daily = view.mode === 'daily';
  const turns = view.coreTurns ?? view.moves;
  const main = daily ? turns : view.score;
  const shown = useCountUp(main, reduceMotion);
  const pulse = useSharedValue(1);
  useEffect(() => {
    if (reduceMotion || main === 0) return;
    pulse.set(withSequence(withTiming(1.12, { duration: 120, easing: Easing.out(Easing.quad) }), withTiming(1, { duration: 260 })));
  }, [main, reduceMotion, pulse]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: pulse.get() }] }));
  const shownBest = Math.max(best, view.over ? view.score : 0);
  const total = view.manifest?.length ?? 0;
  const found = view.manifestFound.length;
  // D24: "1,240 · Lv 3 · ■■□" (level and lives moved up from the mission row).
  // T-0719: endless adds the best after the lives ("· best 4.2k"), and an
  // accent "new best" once this game passes it. The daily keeps its turns line.
  const bestTag = daily || shownBest <= 0 ? null : view.score > best && best > 0 ? 'new' : 'best';
  const rest = daily
    ? `turn${turns === 1 ? '' : 's'}${total ? ` · ${found} of ${total} found` : ''}${view.coreTurns != null ? ' · done' : ''}`
    : view.missions
      ? `· Lv ${view.chapter + 1}${view.missions.some((m) => m.challenge) ? ' challenge' : ''}`
      : '';
  return (
    <View style={styles.scoreLine} testID="combine-score">
      <Animated.Text style={[styles.scoreNum, { color: colors.ink }, style]}>{shown.toLocaleString('en')}</Animated.Text>
      {rest ? (
        <Text style={[styles.scoreRest, { color: colors.muted }]} numberOfLines={1}>
          {rest}
        </Text>
      ) : null}
      {view.lives != null ? (
        <>
          <Text style={[styles.scoreRest, { color: colors.muted }]}>·</Text>
          <HeaderLives lives={view.lives} colors={colors} />
        </>
      ) : null}
      {bestTag ? (
        <Text style={[styles.scoreRest, { color: bestTag === 'new' ? colors.accent : colors.muted, flexShrink: 1 }]} numberOfLines={1}>
          {bestTag === 'new' ? '· new best' : `· best ${compact(shownBest)}`}
        </Text>
      ) : null}
    </View>
  );
}

/** The web's life glyph (.cblives: small ink squares, hollow when lost); a lost life shakes and fades out. */
function HeaderLives({ lives, colors }: { lives: number; colors: Palette }) {
  const reduce = useReducedMotion();
  const prev = useRef(lives);
  const shake = useSharedValue(0);
  const lost = useSharedValue(1);
  useEffect(() => {
    if (lives < prev.current && !reduce) {
      shake.set(withSequence(withTiming(-3, { duration: 50 }), withTiming(3, { duration: 70 }), withTiming(-2, { duration: 70 }), withTiming(0, { duration: 60 })));
      lost.set(1);
      lost.set(withTiming(0, { duration: 600 }));
    }
    prev.current = lives;
  }, [lives, reduce, shake, lost]);
  const row = useAnimatedStyle(() => ({ transform: [{ translateX: shake.get() }] }));
  const fading = useAnimatedStyle(() => ({ opacity: lost.get() }));
  return (
    <Animated.View style={[styles.lives, row]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {Array.from({ length: START_LIVES }, (_, i) => (
        <View key={i} style={[styles.life, { borderColor: colors.ink }]}>
          {i < lives ? <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.ink }]} /> : null}
          {i === lives ? <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bad }, fading]} /> : null}
        </View>
      ))}
    </Animated.View>
  );
}

/** 4,200, then 12.3k and 1.2m: the header's short best (T-0719). */
function compact(x: number): string {
  if (x < 10_000) return x.toLocaleString('en');
  const [d, u] = x < 1_000_000 ? [1_000, 'k'] : [1_000_000, 'm'];
  return `${(Math.floor((x / d) * 10) / 10).toString()}${u}`;
}

/** What the title's score line says, for screen readers. */
function scoreA11y(view: CombineView, best: number): string {
  if (view.mode === 'daily') {
    const total = view.manifest?.length ?? 0;
    const head = view.coreTurns != null ? `Core found in ${view.coreTurns} turns` : `${view.moves} turns so far, fewer ranks higher`;
    return total ? `${head}, ${view.manifestFound.length} of ${total} found` : head;
  }
  const lv = view.missions ? `, level ${view.chapter + 1}${view.missions.some((m) => m.challenge) ? ', a challenge' : ''}` : '';
  const lives = view.lives != null ? `, ${view.lives} of ${START_LIVES} lives` : '';
  const b = best <= 0 ? '' : view.score > best ? ', a new best' : `, best ${best}`;
  return `Score ${view.score}${lv}${lives}${b}`;
}

const SEEN_THEMES = 'combine:themes-seen';

/**
 * Themes this device hasn't played yet get "• New" in the Theme submenu.
 * The first time any themes load, all of them count as seen (like the web's
 * age banner priming), so only themes published later are marked; playing a
 * theme clears its mark.
 */
function useUnseenThemes(themes: CombineTheme[], playing: string | null): ReadonlySet<string> {
  const [seen, setSeen] = useState<string[] | null>(() => {
    const raw = deviceStore.get(SEEN_THEMES);
    try {
      return raw ? (JSON.parse(raw) as string[]) : null;
    } catch {
      return null;
    }
  });
  // Adjusting state during render, as React advises; the write follows in an effect.
  if (themes.length > 0) {
    const base = seen ?? themes.map((t) => t.code);
    const next = playing && !base.includes(playing) ? [...base, playing] : base;
    if (next !== seen) setSeen(next);
  }
  useEffect(() => {
    if (seen) deviceStore.set(SEEN_THEMES, JSON.stringify(seen));
  }, [seen]);
  const known = new Set(seen ?? themes.map((t) => t.code));
  return new Set(themes.filter((t) => !known.has(t.code)).map((t) => t.code));
}

/** "Endless ⌄" / "Daily · Dec 11 ⌄" over the score: the modes and themes, like the web's mode sheet. */
/** Where a run-detail row in the title menu leads. */
export type InfoTarget = 'scores' | 'journey' | 'history' | 'howto';

/**
 * The title menu's first section (D24 trial): the current run in numbers,
 * from the view the client already holds. Each row is a real item that opens
 * the matching detail (so iOS draws it at full contrast, not greyed out).
 * Copy follows the web's end card where it shows the same stat.
 */
export function runInfo(
  view: CombineView,
  mode: string,
  themeName: string,
  best: number,
): { title: string; rows: { text: string; to: InfoTarget; image: SFSymbol }[] } {
  const n = (x: number) => x.toLocaleString('en');
  if (mode === 'daily' || view.daily) {
    const core = view.manifest?.length ?? 0;
    const bonus = view.bonus?.length ?? 0;
    return {
      title: `Daily · ${view.daily ? shortDay(view.daily) : ''}`.trim(),
      rows: [
        { text: `Turns ${n(view.coreTurns ?? view.moves)}`, to: 'scores', image: 'chart.bar' },
        {
          text: `Found ${view.manifestFound.length} of ${core}${bonus ? ` · bonus ${view.bonusFound.length} of ${bonus}` : ''}`,
          to: 'journey',
          image: 'flag',
        },
      ],
    };
  }
  const made = Object.values(view.madeCounts).reduce((a, b) => a + b, 0);
  const rows: { text: string; to: InfoTarget; image: SFSymbol }[] = [
    { text: `Score ${n(view.score)}${best > 0 ? ` · best ${n(best)}` : ''}`, to: 'scores', image: 'chart.bar' },
  ];
  if (view.missions) {
    const toNext = MISSIONS_PER_LEVEL - view.levelProgress;
    rows.push({ text: `Level ${view.chapter + 1} · ${toNext} mission${toNext === 1 ? '' : 's'} to the next`, to: 'journey', image: 'flag' });
  } else {
    rows.push({ text: `Chapter ${view.chapter + 1}`, to: 'journey', image: 'flag' });
  }
  if (view.lives != null) rows.push({ text: `Lives ${view.lives} of ${START_LIVES}`, to: 'howto', image: 'square.fill' });
  // "longest chain", not "longest": the row opens History, whose ×N badges
  // are how often each thing was made, so a bare "longest ×2" read as a
  // per-item count (T-0629). Same words as the share text.
  rows.push({
    text: `${n(made)} things made${view.longest > 1 ? ` · longest chain ×${view.longest}` : ''}`,
    to: 'history',
    image: 'clock.arrow.circlepath',
  });
  return { title: `Endless · ${themeName}`, rows };
}

export function ModeTitle({
  view,
  mode,
  theme,
  themes,
  themeName,
  colors,
  inTutorial,
  best,
  spotScore,
  tutorialSeen,
  onTutorial,
  onInfo,
  onPick,
  onSheet,
  onExitTutorial,
}: {
  view: CombineView | null;
  mode: string;
  theme: string;
  themes: CombineTheme[];
  themeName: string;
  colors: Palette;
  inTutorial: boolean;
  best: number;
  /** The tutorial's spotlight on the score. */
  spotScore: boolean;
  tutorialSeen: boolean;
  onTutorial: () => void;
  /** A run-detail row: open the matching sheet. */
  onInfo: (to: InfoTarget) => void;
  onPick: (mode: 'daily' | 'endless', theme: string) => void;
  /** The web harness: the mode sheet. */
  onSheet: () => void;
  onExitTutorial: () => void;
}) {
  const label = modeLabel(view, mode, inTutorial);
  const unseen = useUnseenThemes(themes, inTutorial || mode === 'daily' ? null : theme);
  const trigger = (
    <View style={styles.titleWrap} pointerEvents={NATIVE_MENUS && !inTutorial ? 'none' : 'auto'}>
      <View style={styles.title}>
        <Text style={[styles.titleText, { color: mode === 'daily' ? colors.accent : colors.ink }]} numberOfLines={1}>
          {label}
        </Text>
        {inTutorial ? (
          <Text style={[styles.titleText, { color: colors.muted }]}>✕</Text>
        ) : (
          <Chevron color={colors.ink} />
        )}
      </View>
      {view ? (
        <Spot on={spotScore} colors={colors} radius={6}>
          <ScoreLine view={view} best={best} colors={colors} />
        </Spot>
      ) : null}
    </View>
  );
  const score = view ? `. ${scoreA11y(view, best)}` : '';
  const a11y = inTutorial
    ? `Tutorial${score}. Exit the tutorial`
    : `Theme: ${mode === 'daily' ? `Daily, ${view?.daily ?? ''}` : `Endless, ${themeName}`}${score}. Change theme`;
  // In the tutorial the title leaves it, as the web's mode button does.
  if (inTutorial || !NATIVE_MENUS) {
    return (
      <Pressable onPress={inTutorial ? onExitTutorial : onSheet} accessibilityRole="button" accessibilityLabel={a11y} hitSlop={8}>
        {trigger}
      </Pressable>
    );
  }
  const on = (yes: boolean) => (yes ? ('on' as const) : ('off' as const));
  // The web's mode sheet (ModeThemePicker): the modes, then the theme
  // (fixed to today's for the daily), then the tutorial.
  // Themes always pick endless.
  const themeMode = 'endless';
  const current = themes.find((t) => t.code === theme)?.label ?? themeName;
  // The run's numbers first: read-only rows (disabled, so a tap does nothing).
  // Android's dropdown has no section headers, so its title is a row too.
  const info = view && !view.over ? runInfo(view, mode, current, best) : null;
  const infoRows: MenuAction[] = info
    ? [
        {
          id: 'run',
          title: info.title,
          displayInline: true,
          subactions: [
            // Android's dropdown has no section headers: the title is a plain row.
            ...(Platform.OS === 'android' ? [{ id: 'info:title', title: info.title, titleColor: colors.muted, attributes: { disabled: true } }] : []),
            ...info.rows.map((r) => ({ id: `info:${r.to}`, title: r.text, image: r.image })),
          ],
        },
      ]
    : [];
  const actions: MenuAction[] = [
    ...infoRows,
    {
      id: 'modes',
      title: 'Mode',
      displayInline: true,
      subactions: [
        { id: `endless:${theme}`, title: 'Endless', image: 'infinity', state: on(mode === 'endless') },
        { id: 'daily:everything', title: 'Daily', image: 'calendar', state: on(mode === 'daily') },
      ],
    },
    {
      id: 'theme',
      title: mode === 'daily' ? 'Theme — fixed to today’s daily' : `Theme: ${current}`,
      image: 'square.stack',
      attributes: { disabled: mode === 'daily' },
      subactions: themes.map((t) => ({ id: `${themeMode}:${t.code}`, title: unseen.has(t.code) ? `${t.label} • New` : t.label, state: on(mode !== 'daily' && theme === t.code) })),
    },
    {
      id: 'more',
      title: '',
      displayInline: true,
      subactions: [{ id: 'tutorial', title: tutorialSeen ? 'Replay the tutorial' : 'New here? Play the tutorial', image: 'book' }],
    },
  ];
  return (
    <MenuView
      title="Choose a mode"
      actions={actions}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === 'tutorial') return onTutorial();
        if (nativeEvent.event.startsWith('info:')) {
          const to = nativeEvent.event.slice(5);
          if (to === 'scores' || to === 'journey' || to === 'history' || to === 'howto') onInfo(to);
          return;
        }
        const [m, t] = nativeEvent.event.split(':');
        if (m !== 'daily' && m !== 'endless') return;
        if (m === mode && (m === 'daily' || t === theme)) return;
        onPick(m, t);
      }}
      testID="combine-mode">
      <View accessible accessibilityRole="button" accessibilityLabel={a11y}>
        {trigger}
      </View>
    </MenuView>
  );
}

/** The game switch (when Link is in progress) and More. */
export function HeaderRight({
  colors,
  inTutorial,
  spotMore,
  canEnd,
  canRestart,
  restartScore,
  canShare,
  onRestart,
  onShare,
  onSheet,
  onBook,
  onScores,
  onHelp,
  onTutorial,
  onFeedback,
  onEnd,
}: {
  colors: Palette;
  inTutorial: boolean;
  spotMore: boolean;
  canEnd: boolean;
  /** Endless, not the daily: Restart current run, as the web's mode sheet offers. */
  canRestart: boolean;
  /** The score a restart would bank (0: nothing to save). */
  restartScore: number;
  /** The daily is done: Share today's result. */
  canShare: boolean;
  onRestart: () => void;
  onShare: () => void;
  /** The More sheet: the web harness and the tutorial. */
  onSheet: () => void;
  onBook: () => void;
  /** D24: best scores and recent runs. */
  onScores: () => void;
  onHelp: () => void;
  onTutorial: () => void;
  onFeedback: () => void;
  onEnd: () => void;
}) {
  const settings = useSettings();
  const soundOn = settings.sound && (settings.music !== 'off' || settings.sfxPack !== 'off');
  const [haptics, setHaptics] = useSetting('haptics');
  const dots = (
    <View style={styles.more} pointerEvents={NATIVE_MENUS && !inTutorial ? 'none' : 'auto'}>
      <Svg width={18} height={18} viewBox="0 0 24 24" aria-hidden>
        <Circle cx={12} cy={5} r={1.8} fill={colors.ink} />
        <Circle cx={12} cy={12} r={1.8} fill={colors.ink} />
        <Circle cx={12} cy={19} r={1.8} fill={colors.ink} />
      </Svg>
    </View>
  );
  let more;
  if (inTutorial || !NATIVE_MENUS) {
    more = (
      <Spot on={spotMore} colors={colors} radius={16}>
        <Pressable onPress={onSheet} accessibilityRole="button" accessibilityLabel="More" hitSlop={6}>
          {dots}
        </Pressable>
      </Spot>
    );
  } else {
    const on = (yes: boolean) => (yes ? ('on' as const) : ('off' as const));
    const actions: MenuAction[] = [
      {
        id: 'run',
        title: '',
        displayInline: true,
        subactions: [
          { id: 'book', title: 'Collection', image: 'books.vertical' },
          { id: 'scores', title: 'Your scores', image: 'trophy' },
          { id: 'help', title: 'How to play', image: 'questionmark.circle' },
          { id: 'tutorial', title: 'Replay tutorial', image: 'graduationcap' },
          { id: 'feedback', title: 'Send feedback', image: 'bubble.left' },
        ],
      },
      {
        id: 'settings',
        title: '',
        displayInline: true,
        subactions: [
          { id: 'sound', title: 'Sound', image: soundOn ? 'speaker.wave.2' : 'speaker.slash' },
          { id: 'look', title: 'Look', image: 'paintpalette' },
          { id: 'haptics', title: 'Haptics', image: 'iphone.radiowaves.left.and.right', state: on(haptics) },
        ],
      },
      {
        id: 'runs',
        title: '',
        displayInline: true,
        subactions: [
          ...(canShare ? [{ id: 'share', title: 'Share today’s result', image: 'square.and.arrow.up' } as MenuAction] : []),
          ...(canRestart ? [{ id: 'restart', title: 'Restart this game', image: 'arrow.counterclockwise', attributes: { destructive: true } } as MenuAction] : []),
          { id: 'end', title: 'End game', image: 'flag.checkered', attributes: { destructive: true, disabled: !canEnd } },
        ],
      },
    ];
    more = (
      <MenuView
        actions={actions}
        onPressAction={({ nativeEvent }) => {
          switch (nativeEvent.event) {
            case 'book':
              return onBook();
            case 'scores':
              return onScores();
            case 'help':
              return onHelp();
            case 'tutorial':
              return onTutorial();
            case 'feedback':
              return onFeedback();
            case 'sound':
              // The web's More → Sound: the Music and sound sheet (T-0575).
              return openSoundSheet();
            case 'look':
              // Combine looks (T-0797): how the tiles are drawn.
              return openLookSheet();
            case 'haptics':
              return setHaptics(!haptics);
            case 'share':
              return onShare();
            case 'restart':
              return Alert.alert(
                'Restart this game?',
                restartScore > 0 ? `Your ${restartScore.toLocaleString('en')} points will be saved.` : 'Your board will be cleared.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  { text: restartScore > 0 ? 'Save and restart' : 'Restart', style: restartScore > 0 ? 'default' : 'destructive', onPress: onRestart },
                ],
              );
            case 'end':
              return Alert.alert('End this game?', 'Your score is banked as it stands.', [
                { text: 'Keep playing', style: 'cancel' },
                { text: 'End game', style: 'destructive', onPress: onEnd },
              ]);
          }
        }}
        testID="combine-more">
        <View accessible accessibilityRole="button" accessibilityLabel="More">
          {dots}
        </View>
      </MenuView>
    );
  }
  return (
    <View style={[styles.right, Platform.OS === 'web' && styles.webPad]}>
      <NowPlayingHeaderChip exclude="combine" compact />
      {more}
    </View>
  );
}

const styles = StyleSheet.create({
  titleWrap: { alignItems: 'center', paddingHorizontal: 6, maxWidth: 220 },
  title: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1, maxWidth: '100%' },
  titleText: { fontFamily: Fonts.bold, fontSize: 16, lineHeight: 20, flexShrink: 1 },
  scoreLine: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4 },
  lives: { flexDirection: 'row', gap: 2, marginLeft: 4 },
  life: { width: 7, height: 7, borderWidth: 1, borderRadius: 1, overflow: 'hidden' },
  scoreNum: { fontFamily: Fonts.monoMedium, fontSize: 13, lineHeight: 16, fontWeight: '700' },
  scoreRest: { fontSize: 12, lineHeight: 16, flexShrink: 1, marginLeft: 4 },
  right: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  webPad: { paddingRight: 12 },
  // Bare dots, no ring (T-0812): iOS 26 already draws a glass circle round each header item.
  more: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
});
