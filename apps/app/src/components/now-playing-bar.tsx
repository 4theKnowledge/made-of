import { router, useIsFocused, usePathname, useSegments, type Href } from 'expo-router';
import { createContext, use, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  cubicBezier,
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  FadeOutDown,
  LayoutAnimationConfig,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SafeAreaView as ScreensSafeAreaView } from 'react-native-screens/experimental';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { Text } from '@/components/text';
import { Border, Fonts, MaxContentWidth, Spacing, TierFill, TileInk } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { haptic } from '@/lib/haptics';
import { isGameRoute, minimiseNowPlaying, useNowPlaying, type NowPlaying, type NowPlayingGame } from '@/lib/now-playing';

/**
 * The "now playing" bar (T-0552): while a game is in progress, a slim bar
 * sits at the bottom of the screen, like a music app's mini player: above
 * the tab bar on the tabs, above the home indicator on other screens (item
 * pages and the like). Tap it to go back into the game. Swipe it down (or
 * tap its chevron) and it collapses to a round chip in the trailing corner;
 * tap the chip (or swipe it up) to open the bar out again. Collapsed
 * is remembered until the game changes. Nothing here ends a game.
 *
 * On a game screen (Link, Combine) nothing is drawn at the bottom, so the
 * board, tray and controls are never covered: the other game shows as
 * `NowPlayingHeaderChip` in that screen's header instead.
 *
 * Wiring:
 * - The root layout renders `NowPlayingOverlay` once, over the stack (and
 *   not while the welcome cards show).
 * - Screens pad their scroll content by `useNowPlayingInset()`, which is
 *   the full bar's height while it shows and 0 otherwise (the chip floats
 *   in the corner). The shared `Screen` frame does this.
 * - The tabs layout wraps its tabs in `NowPlayingTabs`, and each tab's
 *   `Screen` drops a `TabBarProbe` that reports where the native tab bar's
 *   top edge is, since the root can't see the tab bar: on iOS each tab has
 *   its own safe-area provider whose bottom inset includes the tab bar, and
 *   on Android the tab content already stops at the tab bar.
 */

/** The bar's height, and the gap between it and whatever is below. */
export const NOW_PLAYING_HEIGHT = 56;
const GAP = Spacing.two;
const CHIP = 48;
const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const CSS_EASE_OUT = cubicBezier(0.23, 1, 0.32, 1);
const SNAP = { duration: 400, dampingRatio: 0.8 } as const;

/**
 * How far the tab bar (with the system inset under it) reaches up from the
 * bottom of the screen, as the focused tab screen last measured it.
 */
let tabBarHeight: number | null = null;
const tabBarListeners = new Set<() => void>();
function setTabBarHeight(v: number) {
  if (v === tabBarHeight) return;
  tabBarHeight = v;
  for (const l of tabBarListeners) l();
}
function subscribeTabBar(l: () => void) {
  tabBarListeners.add(l);
  return () => {
    tabBarListeners.delete(l);
  };
}
// A plain `use…` function, not a method named `use`: the React Compiler
// treats a `.use()` call like React's `use` and may cache it, which skips
// the hook on re-render ("Rendered fewer hooks than expected").
function useTabBarHeight(): number | null {
  return useSyncExternalStore(
    subscribeTabBar,
    () => tabBarHeight,
    () => null,
  );
}

/* ---------- The tab bar's height ---------- */

const InTabs = createContext(false);

/** Wraps the tab navigator, so tab screens measure the tab bar for the bar. */
export function NowPlayingTabs({ children }: { children: ReactNode }) {
  return <InTabs value>{children}</InTabs>;
}

/**
 * Inside a tab screen (the `Screen` frame draws it): measures how much of
 * the bottom the native tab bar takes, so the root's bar can sit flush on
 * it. A react-native-screens SafeAreaView (bottom edge, system + interface
 * insets) pads by the platform's own safe area for this view: on iOS
 * UIKit's (tab bar, its iOS 26 accessory if any, home indicator), on
 * Android the tab bar plus the navigation bar. The padding (outer height
 * minus inner height) is the number. Pure layout sizes, no window
 * coordinates, and only reported while this screen is focused, so a push
 * transition or a covered tab never leaves a stale value behind.
 * Web (the test harness) has its tabs as a header: nothing at the bottom.
 */
export function TabBarProbe() {
  const inTabs = use(InTabs);
  const focused = useIsFocused();
  const [outer, setOuter] = useState(0);
  const [inner, setInner] = useState(0);
  const measured = Platform.OS === 'web' ? 0 : outer > 0 && inner > 0 ? outer - inner : null;
  useEffect(() => {
    if (inTabs && focused && measured != null && measured >= 0) setTabBarHeight(Math.round(measured));
  }, [inTabs, focused, measured]);
  if (!inTabs || Platform.OS === 'web') return null;
  return (
    <ScreensSafeAreaView
      pointerEvents="none"
      edges={{ bottom: true }}
      insetType="all"
      style={StyleSheet.absoluteFill}
      onLayout={(e) => setOuter(e.nativeEvent.layout.height)}>
      <View style={styles.fill} onLayout={(e) => setInner(e.nativeEvent.layout.height)} />
    </ScreensSafeAreaView>
  );
}

/* ---------- Placement ---------- */

/**
 * iOS 26+: the full bar lives in the tab bar's own accessory slot
 * (`NativeTabs.BottomAccessory`, Apple Music's mini-player place), so UIKit
 * places it on the tab bar and insets content for it. Elsewhere (Android,
 * older iOS) the root overlay draws it over the measured tab bar.
 */
export const USES_TAB_ACCESSORY = Platform.OS === 'ios' && parseInt(String(Platform.Version), 10) >= 26;

/** What the bottom of the current screen shows: the entry, or nothing on a game screen. */
export function useBottomEntry(): NowPlaying | null {
  const here = usePathname();
  const entry = useNowPlaying(here);
  return isGameRoute(here) ? null : entry;
}

/**
 * Bottom padding a screen's scroll content needs so nothing hides under the
 * overlay bar. 0 when it's a chip (it floats in the corner), hidden, or in
 * the iOS 26 accessory (the safe area already covers that).
 */
export function useNowPlayingInset(): number {
  const entry = useBottomEntry();
  return entry && !entry.minimised && !USES_TAB_ACCESSORY ? NOW_PLAYING_HEIGHT + GAP : 0;
}

/**
 * iOS: tab pages scroll under the tab bar (and its now-playing accessory),
 * so the page shows through around them instead of stopping at a solid
 * strip. The page's SafeArea then skips its bottom edge
 * (`SCROLL_UNDER_TAB_BAR`) and pads its scroll content by this instead: the
 * measured tab bar height on a tab, else nothing (the SafeArea keeps its
 * bottom edge off tabs). Android's bottom navigation is opaque, so content
 * stops above it as before.
 */
export const SCROLL_UNDER_TAB_BAR = Platform.OS === 'ios';
export function useUnderTabBarInset(): number {
  const inTabs = use(InTabs);
  const measured = useTabBarHeight();
  return SCROLL_UNDER_TAB_BAR && inTabs ? (measured ?? 0) : 0;
}

/** Tab routes are the (tabs) group's; everything else is a stack screen. */
function useOnTabs() {
  const segments = useSegments() as string[];
  return segments.length === 0 || segments[0] === '(tabs)';
}

/** Back into a game: back down the stack if it's already open, otherwise pushed. */
function resume(entry: NowPlaying) {
  haptic('move');
  router.navigate(entry.href as Href);
}

function collapse(game: NowPlayingGame, minimised: boolean) {
  haptic('move');
  minimiseNowPlaying(game, minimised);
}

/**
 * The bar (or its chip), once, at the root. Moves between the tab bar's
 * edge and the home indicator as you go between tabs and other screens.
 */
export function NowPlayingOverlay() {
  const bottomEntry = useBottomEntry();
  // On iOS 26 the full bar is the tab bar's accessory; only the chip is drawn here.
  const entry = bottomEntry && USES_TAB_ACCESSORY && !bottomEntry.minimised ? null : bottomEntry;
  const onTabs = useOnTabs();
  const measured = useTabBarHeight();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();

  // Worked out from the current route on every render, so coming back from
  // a pushed screen puts it straight back on the tab bar. On the tabs: the
  // measured tab bar (until a tab has measured it, the platform's standard
  // bar over the bottom inset). Elsewhere: the bottom safe area.
  const tabOffset = measured ?? insets.bottom + (Platform.select({ ios: 49, android: 80 }) ?? 0);
  const offset = (onTabs ? tabOffset : insets.bottom) + GAP;
  const enter = (reduced ? FadeIn : FadeInDown).duration(220).easing(EASE_OUT);
  const exit = (reduced ? FadeOut : FadeOutDown).duration(160).easing(EASE_OUT);

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {/* Whatever is showing at launch doesn't slide in. */}
      <LayoutAnimationConfig skipEntering>
        {entry ? (
          // Two layers: the outer one moves with the route (a transform
          // transition), the inner one fades in and out (layout animations
          // own their view's transform).
          <Animated.View
            pointerEvents="box-none"
            style={[
              styles.dock,
              entry.minimised && styles.dockChip,
              {
                transform: [{ translateY: -offset }],
                transitionProperty: 'transform',
                transitionDuration: reduced ? 0 : 250,
                transitionTimingFunction: CSS_EASE_OUT,
              },
            ]}>
            <Animated.View
              key={`${entry.game}:${entry.minimised ? 'chip' : 'bar'}`}
              entering={enter}
              exiting={exit}
              pointerEvents="box-none"
              style={entry.minimised ? null : styles.full}>
              {entry.minimised ? <SwipeChip entry={entry} /> : <SwipeBar entry={entry} />}
            </Animated.View>
          </Animated.View>
        ) : null}
      </LayoutAnimationConfig>
    </View>
  );
}

/** The bar, following a downward drag; far or fast enough collapses it to the chip. */
function SwipeBar({ entry }: { entry: NowPlaying }) {
  const drag = useSharedValue(0);
  const game = entry.game;
  const pan = usePanGesture({
    activeOffsetY: [-10, 10],
    failOffsetX: [-20, 20],
    onUpdate: (e) => {
      'worklet';
      // Free downwards, stiff upwards.
      drag.set(e.translationY > 0 ? e.translationY : e.translationY / 6);
    },
    onDeactivate: (e) => {
      'worklet';
      if (e.translationY > 28 || e.velocityY > 600) scheduleOnRN(collapse, game, true);
      drag.set(withSpring(0, { ...SNAP, velocity: e.velocityY }));
    },
  });
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: drag.get() }] }));
  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[styles.full, style]}>
        <NowPlayingBar entry={entry} />
      </Animated.View>
    </GestureDetector>
  );
}

/** The chip, following an upward drag; far or fast enough opens the bar out. */
function SwipeChip({ entry }: { entry: NowPlaying }) {
  const drag = useSharedValue(0);
  const game = entry.game;
  const pan = usePanGesture({
    activeOffsetY: [-10, 10],
    onUpdate: (e) => {
      'worklet';
      drag.set(e.translationY < 0 ? e.translationY : e.translationY / 6);
    },
    onDeactivate: (e) => {
      'worklet';
      if (e.translationY < -20 || e.velocityY < -600) scheduleOnRN(collapse, game, false);
      drag.set(withSpring(0, { ...SNAP, velocity: e.velocityY }));
    },
  });
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: drag.get() }] }));
  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={style}>
        <NowPlayingChip entry={entry} onExpand={() => collapse(game, false)} />
      </Animated.View>
    </GestureDetector>
  );
}

/**
 * The bar's iOS 26 form, inside `NativeTabs.BottomAccessory`: flat on the
 * system's glass capsule (no card of its own). Two copies render, one per
 * placement; neither holds state.
 */
export function NowPlayingAccessory({ entry, inline }: { entry: NowPlaying; inline: boolean }) {
  const c = useTheme();
  return (
    <View style={styles.accessory}>
      <Pressable
        onPress={() => resume(entry)}
        accessibilityRole="button"
        accessibilityLabel={`Back to ${entry.title}`}
        accessibilityHint={entry.detail}
        style={({ pressed }) => [styles.accessoryMain, pressed && { opacity: 0.6 }]}>
        <GameGlyph game={entry.game} size={inline ? 26 : 30} />
        <View style={styles.text}>
          <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={[styles.title, { color: c.ink }]}>
            {entry.title}
          </Text>
          {inline ? null : (
            <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={[styles.detail, { color: c.muted }]}>
              {entry.detail}
            </Text>
          )}
        </View>
      </Pressable>
      {inline ? null : (
        <Pressable
          onPress={() => collapse(entry.game, true)}
          accessibilityRole="button"
          accessibilityLabel="Minimise"
          accessibilityHint="Shrinks this to a small button in the corner. The game carries on."
          hitSlop={6}
          style={({ pressed }) => [styles.accessoryButton, pressed && { opacity: 0.6 }]}>
          <Svg width={16} height={16} viewBox="0 0 16 16" aria-hidden>
            <Path d="M3.5 6 8 10.5 12.5 6" fill="none" stroke={c.ink} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        </Pressable>
      )}
    </View>
  );
}

/** The bar itself: game tile, title, one line of detail, open chevron, and the minimise chevron. */
export function NowPlayingBar({ entry }: { entry: NowPlaying }) {
  const c = useTheme();
  return (
    // The shadow sits outside the clipped, rounded body.
    <View style={styles.shadow}>
      <View style={[styles.bar, { borderColor: c.ink, backgroundColor: c.surface }]}>
        <Pressable
          onPress={() => resume(entry)}
          accessibilityRole="button"
          accessibilityLabel={`Back to ${entry.title}`}
          accessibilityHint={entry.detail}
          style={({ pressed }) => [styles.main, pressed && { backgroundColor: c.soft }]}>
          <GameGlyph game={entry.game} />
          <View style={styles.text}>
            <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={[styles.title, { color: c.ink }]}>
              {entry.title}
            </Text>
            <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={[styles.detail, { color: c.muted }]}>
              {entry.detail}
            </Text>
          </View>
          <Svg width={16} height={16} viewBox="0 0 16 16" aria-hidden>
            <Path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke={c.muted} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        </Pressable>
        <View style={[styles.divider, { backgroundColor: c.line }]} />
        <Pressable
          onPress={() => collapse(entry.game, true)}
          accessibilityRole="button"
          accessibilityLabel="Minimise"
          accessibilityHint="Shrinks this to a small button in the corner. The game carries on."
          style={({ pressed }) => [styles.minimise, pressed && { backgroundColor: c.soft }]}>
          <Svg width={16} height={16} viewBox="0 0 16 16" aria-hidden>
            <Path d="M3.5 6 8 10.5 12.5 6" fill="none" stroke={c.muted} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        </Pressable>
      </View>
    </View>
  );
}

const GAME_NAME: Record<NowPlayingGame, string> = { link: 'Link', combine: 'Combine' };

/**
 * The round chip: the game's tile with a small "in progress" dot.
 * - At the bottom (`onExpand`): tap (or swipe up) opens the full bar out
 *   again; the bar is what goes to the game.
 * - In a game's header (no `onExpand`): tap switches to that game.
 */
export function NowPlayingChip({ entry, size = CHIP, onExpand }: { entry: NowPlaying; size?: number; onExpand?: () => void }) {
  const c = useTheme();
  const name = GAME_NAME[entry.game];
  return (
    <Pressable
      onPress={onExpand ?? (() => resume(entry))}
      accessibilityRole="button"
      accessibilityLabel={onExpand ? `Show ${name} in progress` : `Switch to ${entry.title}`}
      accessibilityHint={entry.detail}
      hitSlop={Math.max(0, (44 - size) / 2)}
      style={({ pressed }) => [
        styles.chip,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: entry.game === 'link' ? TierFill.C : TierFill.F,
          transform: [{ scale: pressed ? 0.95 : 1 }],
        },
        size >= CHIP && styles.chipShadow,
      ]}>
      <GlyphMark game={entry.game} size={size * 0.5} />
      <View style={[styles.dot, { backgroundColor: c.accent, borderColor: c.surface }]} />
    </Pressable>
  );
}

/**
 * For a game screen's header (trailing side): the other game in progress,
 * as a small chip that switches to it. Renders nothing when there isn't one.
 * `<NowPlayingHeaderChip exclude="link" />` on Link, `exclude="combine"` on Combine.
 * `compact`: a 32pt glyph-only round button for a header with other buttons (D20).
 */
export function NowPlayingHeaderChip({ exclude, compact }: { exclude: NowPlayingGame; compact?: boolean }) {
  const entry = useNowPlaying(usePathname());
  if (!entry || entry.game === exclude) return null;
  // D20 (T-0561): beside other header buttons, just the game's glyph in a
  // 32pt round button, no dot or shadow, no extra padding.
  if (compact) return <CompactSwitch entry={entry} />;
  // Native headers pad their trailing item; the web test harness's doesn't.
  return (
    <View style={Platform.OS === 'web' ? styles.webHeaderPad : null}>
      <NowPlayingChip entry={entry} size={34} />
    </View>
  );
}

const COMPACT = 32;

function CompactSwitch({ entry }: { entry: NowPlaying }) {
  return (
    <Pressable
      onPress={() => resume(entry)}
      accessibilityRole="button"
      accessibilityLabel={`Switch to ${entry.title}`}
      accessibilityHint={entry.detail}
      hitSlop={(44 - COMPACT) / 2}
      style={({ pressed }) => [
        styles.compact,
        { backgroundColor: entry.game === 'link' ? TierFill.C : TierFill.F, transform: [{ scale: pressed ? 0.94 : 1 }] },
      ]}>
      <GlyphMark game={entry.game} size={COMPACT * 0.6} />
    </Pressable>
  );
}

/** A game's tile: the Play tab's marks, smaller. */
export function GameGlyph({ game, size = 36 }: { game: NowPlayingGame; size?: number }) {
  return (
    <View style={[styles.glyph, { width: size, height: size, backgroundColor: game === 'link' ? TierFill.C : TierFill.F }]}>
      <GlyphMark game={game} size={size * 0.6} />
    </View>
  );
}

function GlyphMark({ game, size }: { game: NowPlayingGame; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      {game === 'link' ? (
        <>
          <Circle cx={8} cy={22} r={4.5} fill="none" stroke={TileInk} strokeWidth={2.8} />
          <Circle cx={24} cy={10} r={4.5} fill="none" stroke={TileInk} strokeWidth={2.8} />
          <Path d="M11.5 19 20.5 13" stroke={TileInk} strokeWidth={2.8} strokeLinecap="round" />
        </>
      ) : (
        <>
          <Rect x={3} y={9} width={11} height={11} rx={2} fill="none" stroke={TileInk} strokeWidth={2.8} />
          <Rect x={18} y={9} width={11} height={11} rx={2} fill="none" stroke={TileInk} strokeWidth={2.8} />
          <Path d="M16 24v5M13.5 26.5h5" stroke={TileInk} strokeWidth={2.8} strokeLinecap="round" />
        </>
      )}
    </Svg>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  webHeaderPad: { marginRight: Spacing.three },
  compact: {
    width: COMPACT,
    height: COMPACT,
    borderRadius: COMPACT / 2,
    borderWidth: Border.width,
    borderColor: TileInk,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accessory: { flex: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: Spacing.three },
  accessoryMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 44 },
  accessoryButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  dock: { position: 'absolute', left: Spacing.three, right: Spacing.three, bottom: 0, alignItems: 'center' },
  dockChip: { left: undefined, alignItems: 'flex-end' },
  full: { width: '100%', alignItems: 'center' },
  shadow: { width: '100%', maxWidth: MaxContentWidth, borderRadius: Border.radius * 2, boxShadow: '0 4px 14px rgba(0, 0, 0, 0.16)' },
  bar: {
    minHeight: NOW_PLAYING_HEIGHT,
    flexDirection: 'row',
    alignItems: 'stretch',
    borderWidth: Border.width,
    borderRadius: Border.radius * 2,
    overflow: 'hidden',
  },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.three, paddingLeft: 10, paddingRight: Spacing.two },
  text: { flex: 1, minWidth: 0 },
  title: { fontFamily: Fonts.bold, fontSize: 15, lineHeight: 20 },
  detail: { fontFamily: Fonts.body, fontSize: 13, lineHeight: 18 },
  divider: { width: StyleSheet.hairlineWidth, marginVertical: 12 },
  minimise: { width: 48, alignItems: 'center', justifyContent: 'center' },
  glyph: { borderWidth: Border.width, borderColor: TileInk, borderRadius: Border.radius, alignItems: 'center', justifyContent: 'center' },
  chip: {
    borderWidth: Border.width,
    borderColor: TileInk,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipShadow: { boxShadow: '0 4px 14px rgba(0, 0, 0, 0.2)' },
  dot: { position: 'absolute', top: -1, right: -1, width: 12, height: 12, borderRadius: 6, borderWidth: 2 },
});
