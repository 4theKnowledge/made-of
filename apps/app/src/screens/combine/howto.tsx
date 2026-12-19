import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { Text } from '@/components/text';
import { Fonts, TierFill, type Palette, type Tier } from '@/constants/theme';

import { CHALLENGE_CRUMBLE, CHALLENGE_EVERY, CHALLENGE_NEED_EXTRA, CHALLENGE_REWARD, CHALLENGE_TURNS, ESCALATE_NEED_EVERY, ESCALATE_REWARD_STEP, HELPER_CHANCE, MISSION_FLAT_REWARD, MISSION_MAKE_REWARD, SCORE_RULES } from './core';
import { CbButton, Sheet } from './sheets';

/**
 * The web's How to play for Combine (howToPlay.tsx + HowToPlay.tsx, T-0461):
 * the rules of the mode you're in as a carousel, one step at a time, each
 * with the web's animated ink-tile glyph. Same titles, copy, order and
 * controls (arrows, dots, swipe, "N / M", Let's go).
 */
type G = (c: Palette) => ReactNode;
type Step = { glyph: G; title: string; body: string; detail?: (c: Palette) => ReactNode };

const HELPERS: Step = {
  glyph: (c) => <GlyphHelpers c={c} />,
  title: 'Helpers get you unstuck',
  body: 'Hints, swaps, moves, pulls and more. Each use spends a charge.',
};
const CRUMBLE: Step = {
  glyph: (c) => <GlyphCrumble c={c} />,
  title: 'Idle tiles crumble',
  body: 'A tile nothing can use yet starts a countdown and falls off when it runs out. The fuller the board, the faster it goes. The game ends when the board fills up.',
};

export function combineHowToPlay(mode: 'endless' | 'daily', missions: boolean): { title: string; steps: Step[] } {
  if (mode === 'daily') {
    return {
      title: 'One puzzle a day, the same for everyone.',
      steps: [
        {
          glyph: (c) => <GlyphList c={c} />,
          title: 'Make today’s list',
          body: 'The list at the top shows what to make. Make everything on it to finish the puzzle.',
        },
        {
          glyph: (c) => <GlyphTurns c={c} />,
          title: 'Fewer turns ranks higher',
          body: 'The leaderboard ranks on how many turns you took to finish the list. Every placement, pull and helper counts as a turn.',
        },
        {
          glyph: (c) => <GlyphBonus c={c} />,
          title: 'Bonus items are optional',
          body: 'After the list, keep going for the harder bonus row. Bonus items don’t cost you anything and only break ties.',
        },
        CRUMBLE,
        HELPERS,
      ],
    };
  }
  if (!missions) {
    return {
      title: 'A long game with no finish line.',
      steps: [
        {
          glyph: (c) => <GlyphScore c={c} />,
          title: 'Every combine scores',
          body: 'Bigger results score more, and shipping a finished thing pays a bonus. Your best score is kept.',
        },
        {
          glyph: (c) => <GlyphLevel c={c} />,
          title: 'Discoveries open chapters',
          body: 'Each new thing you make fills the chapter bar. A new chapter brings new tiles and helpers.',
        },
        CRUMBLE,
        HELPERS,
        pointsStep(false),
      ],
    };
  }
  return {
    title: 'Finish missions, level up, and don’t run out of lives.',
    steps: [
      {
        glyph: (c) => <GlyphMissions c={c} />,
        title: 'Three missions at a time',
        body: 'The cards at the top are your missions. Finish one for points and sometimes a helper, and a new one takes its place. Tap a card to see what it needs.',
      },
      {
        glyph: (c) => <GlyphLevel c={c} />,
        title: 'Three missions, one level',
        body: `Every three missions you finish takes you up a level and gives you a life back. Each level, missions pay ${Math.round(ESCALATE_REWARD_STEP * 100)}% more, and every ${ESCALATE_NEED_EVERY} levels they ask for a little more. Don't like a mission? Redraw trades it for a new one.`,
      },
      {
        glyph: (c) => <GlyphLevel c={c} />,
        title: 'Each level has a focus',
        body: 'Each level has a focus, shown beside the level bar, and its missions lean towards it. Deeper levels ask for things several steps away; the card says how many. A head start pays as if you began at level 1.',
      },
      {
        glyph: (c) => <GlyphLevel c={c} />,
        title: `A challenge every ${CHALLENGE_EVERY} levels`,
        body: `Levels ${CHALLENGE_EVERY}, ${CHALLENGE_EVERY * 2}, ${CHALLENGE_EVERY * 3} and so on open with a challenge instead of three missions: one dark card asking for more than usual (${CHALLENGE_NEED_EXTRA} more new things, things of a kind or finished things) with fewer turns than a mission, as it's the only card (${Math.round(CHALLENGE_TURNS * 100)}% of one). While it's on, the board is framed in red, tiles crumble ${CHALLENGE_CRUMBLE === 1 ? 'a turn' : `${CHALLENGE_CRUMBLE} turns`} sooner and the challenge music plays. Beat it for ${CHALLENGE_REWARD}× a mission's reward and the next level straight away. Miss it and you lose a life, then play the level out with three missions as usual. A challenge can't be redrawn. Past a challenge level, beaten or not, you pick a reward: helpers, redraws, more time, points or every life back.`,
      },
      {
        glyph: (c) => <GlyphLives c={c} />,
        title: 'Watch the turns',
        body: 'The number on each card is how many turns you have left. If it hits zero you lose a life and get a new mission. Lose all three lives and the game ends. Levelling up gives a life back.',
      },
      {
        glyph: (c) => <GlyphNew c={c} />,
        title: 'New things pay best',
        body: 'Making something you’ve never made before pays a big bonus. Making the same thing over and over in one game pays less each time.',
      },
      CRUMBLE,
      HELPERS,
      pointsStep(true),
    ],
  };
}

/** Tier points, lowest first (engine TIER_VALUE). */
const TIER_POINTS = 'Fundamental and Natural 1, Material 2, Component 3, Product 4, System 5';

/**
 * How points work (T-0716): the last step of endless How to play, with the
 * engine's own numbers (SCORE_RULES and the mission rewards), so it can't
 * drift from the scoring. The daily ranks on turns, so it has none.
 */
function pointsStep(missions: boolean): Step {
  const r = SCORE_RULES;
  const extra = Math.round(r.extraIngredient * 100);
  const rows: [string, string][] = [
    ['Each turn', `+${r.move}`],
    ['A combine', `${r.combine} × tier`],
    ['First time this game', `+${r.firstMake} × tier`],
    ['Shipping a finished thing', `+${r.ship} × tier`],
    ['A full board saved', `+${r.rescue} a tile freed`],
    ...(missions
      ? ([
          ['A “make” mission', `${MISSION_MAKE_REWARD} × tier × parts`],
          ['Any other mission', `+${MISSION_FLAT_REWARD}`],
          ['A challenge', `${CHALLENGE_REWARD} × its mission's reward`],
          ['Missions in a row', `+${Math.round(r.streakStep * 100)}% each, to +${Math.round(r.streakStep * r.streakMax * 100)}%`],
          ['A level up', `+${r.level} × level`],
        ] as [string, string][])
      : [['A new chapter', `+${r.level} × chapter`] as [string, string]]),
  ];
  const half = r.repeat.indexOf(0.5) + 1;
  const quarter = r.repeat.indexOf(0.25) + 1;
  return {
    glyph: (c) => <GlyphScore c={c} />,
    title: 'How points work',
    body: `Tier: ${TIER_POINTS}. Chains multiply a combine and a shipment by the chain step, and each part past two adds ${extra}%. Making the same thing again pays half from the ${ordinal(half)} time and a quarter from the ${ordinal(quarter)}.${
      missions
        ? ` Mission rewards grow ${Math.round(ESCALATE_REWARD_STEP * 100)}% a level. Each mission finished in a row adds to the next one's reward; a missed mission ends the streak. A mission sometimes pays a helper too (${Math.round(HELPER_CHANCE * 100)}% of the time).`
        : ''
    }`,
    detail: (c) => (
      <View style={[styles.points, { borderColor: c.line }]} accessibilityRole="list">
        {rows.map(([what, pts], i) => (
          <View
            key={what}
            style={[styles.pointRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }]}
            accessible
            accessibilityLabel={`${what}: ${pts}`}>
            <Text style={[styles.pointWhat, { color: c.ink }]}>{what}</Text>
            <Text style={[styles.pointPts, { color: c.ink }]}>{pts}</Text>
          </View>
        ))}
      </View>
    ),
  };
}

const ordinal = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;

export function HowToSheet({
  open,
  onClose,
  mode,
  missions,
  themeName,
  colors: c,
}: {
  open: boolean;
  onClose: () => void;
  mode: 'endless' | 'daily';
  missions: boolean;
  themeName: string;
  colors: Palette;
}) {
  const h = combineHowToPlay(mode, missions);
  const total = h.steps.length;
  const [idx, setIdx] = useState(0);
  // Back to the first step each time it opens, as on the web.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setIdx(0);
  }
  const at = Math.min(idx, total - 1);
  const step = h.steps[at];
  const prev = () => setIdx((i) => Math.max(0, i - 1));
  const next = () => setIdx((i) => Math.min(total - 1, i + 1));
  const swipe = usePanGesture({
    activeOffsetX: [-20, 20],
    failOffsetY: [-15, 15],
    onDeactivate: (e) => {
      'worklet';
      if (Math.abs(e.translationX) < 40) return;
      scheduleOnRN(e.translationX < 0 ? next : prev);
    },
  });
  return (
    <Sheet open={open} onClose={onClose} colors={c} label="How to play">
      <Text variant="kicker" accessibilityRole="header" accessibilityLabel={`Combine · ${themeName} · how to play. ${h.title}`}>
        Combine · {themeName} · how to play
      </Text>
      <GestureDetector gesture={swipe}>
        <View accessibilityLabel="How to play steps" style={styles.car}>
          <Slide key={at} label={`${at + 1} of ${total}: ${step.title}`}>
            <View style={[styles.glyph, { borderColor: c.ink, backgroundColor: c.bg, boxShadow: `3px 3px 0 ${c.ink}` }]}>
              {step.glyph(c)}
            </View>
            <View style={styles.text}>
              <Text style={[styles.title, { color: c.ink }]}>{step.title}</Text>
              {step.detail?.(c)}
              <Text style={[styles.body, { color: c.muted }]}>{step.body}</Text>
            </View>
          </Slide>
        </View>
      </GestureDetector>
      <View style={styles.nav}>
        <Arrow dir="prev" disabled={at <= 0} onPress={prev} c={c} />
        <View style={styles.dots}>
          {h.steps.map((s, i) => (
            <Pressable
              key={s.title + i}
              onPress={() => setIdx(i)}
              hitSlop={6}
              accessibilityRole="tab"
              accessibilityState={{ selected: i === at }}
              accessibilityLabel={`Step ${i + 1}: ${s.title}`}
              style={[styles.dot, { borderColor: c.ink, backgroundColor: i === at ? c.ink : c.surface }]}
            />
          ))}
        </View>
        <Arrow dir="next" disabled={at >= total - 1} onPress={next} c={c} />
      </View>
      <Text variant="kicker" style={styles.count}>
        {at + 1} / {total}
      </Text>
      <CbButton label="Let’s go" onPress={onClose} colors={c} primary />
    </Sheet>
  );
}

function Slide({ label, children }: { label: string; children: ReactNode }) {
  const reduce = useReducedMotion();
  const p = useSharedValue(0);
  useEffect(() => {
    p.set(withTiming(1, { duration: reduce ? 180 : 220, easing: Easing.out(Easing.quad) }));
  }, [p, reduce]);
  const style = useAnimatedStyle(() => ({
    opacity: p.get(),
    transform: [{ translateX: reduce ? 0 : interpolate(p.get(), [0, 1], [10, 0]) }],
  }));
  return (
    <Animated.View style={[styles.slide, style]} accessibilityLabel={label} accessibilityLiveRegion="polite">
      {children}
    </Animated.View>
  );
}

function Arrow({ dir, disabled, onPress, c }: { dir: 'prev' | 'next'; disabled: boolean; onPress: () => void; c: Palette }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={dir === 'prev' ? 'Previous step' : 'Next step'}
      style={[styles.arr, { borderColor: c.ink, backgroundColor: c.surface, opacity: disabled ? 0.35 : 1 }]}>
      <Svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke={c.ink} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <Path d={dir === 'prev' ? 'M15 6l-6 6 6 6' : 'M9 6l6 6-6 6'} />
      </Svg>
    </Pressable>
  );
}

/* ---------- The web's glyphs (.howto-glyph .hg*, globals.css) ---------- */

/** A looping 0→1 clock, `ms` long, like a CSS `infinite` animation. Still under reduced motion. */
function useLoop(ms: number, alternate = false): SharedValue<number> {
  const reduce = useReducedMotion();
  const t = useSharedValue(0);
  useEffect(() => {
    if (reduce) return;
    t.set(withRepeat(withTiming(1, { duration: ms, easing: Easing.linear }), -1, alternate));
  }, [t, ms, alternate, reduce]);
  return t;
}

/** howtoFuse: scale up 14% at 40% and back. */
function useFuse(ms: number) {
  const t = useLoop(ms);
  return useAnimatedStyle(() => ({ transform: [{ scale: interpolate(t.get(), [0, 0.4, 1], [1, 1.14, 1]) }] }));
}

function MiniTile({ t, size = 14, c, style }: { t: Tier; size?: number; c: Palette; style?: ViewStyle }) {
  return (
    <View
      style={[
        { width: size, height: size, borderWidth: 1.3, borderColor: c.ink, borderRadius: 2, backgroundColor: TierFill[t], boxShadow: `1.5px 1.5px 0 ${c.ink}` },
        style,
      ]}
    />
  );
}

function Card({ c, n, fill, urgent, width = 72 }: { c: Palette; n: number; fill?: boolean; urgent?: boolean; width?: number }) {
  const grow = useLoop(2400);
  const pulse = useLoop(1200);
  const bar = useAnimatedStyle(() => (fill ? { width: interpolate(grow.get(), [0, 0.7, 1], [6, 40, 40]) } : {}));
  const badge = useAnimatedStyle(() => (urgent ? { transform: [{ scale: interpolate(pulse.get(), [0, 0.5, 1], [1, 1.15, 1]) }] } : {}));
  return (
    <View style={[g.card, { width, borderColor: c.ink, backgroundColor: c.surface, boxShadow: `1.5px 1.5px 0 ${c.ink}` }]}>
      <Animated.View style={[g.cardBar, { backgroundColor: fill ? c.ink : c.line }, bar]} />
      <Animated.View style={[g.cardBadge, { backgroundColor: urgent ? c.bad : c.ink }, badge]}>
        <Text style={[g.cardN, { color: urgent ? '#fff' : c.surface }]}>{n}</Text>
      </Animated.View>
    </View>
  );
}

function GlyphMissions({ c }: { c: Palette }) {
  return (
    <View style={{ gap: 4, width: 72 }}>
      <Card c={c} n={12} fill />
      <Card c={c} n={7} />
      <Card c={c} n={20} />
    </View>
  );
}

function Pip({ c, t, i }: { c: Palette; t: SharedValue<number>; i: number }) {
  const reduce = useReducedMotion();
  const ink = c.ink;
  const style = useAnimatedStyle(() => {
    if (reduce) return { backgroundColor: i < 2 ? ink : 'transparent' };
    const ph = (t.get() - i * 0.2 + 1) % 1;
    return { backgroundColor: ph >= 0.33 ? ink : 'transparent' };
  });
  return <Animated.View style={[g.pip, { borderColor: c.ink }, style]} />;
}

function GlyphLevel({ c }: { c: Palette }) {
  const t = useLoop(3000);
  return (
    <View style={[g.box, { borderColor: c.ink, backgroundColor: c.surface, boxShadow: `2px 2px 0 ${c.ink}`, gap: 5, paddingVertical: 7 }]}>
      <Text style={{ fontFamily: Fonts.monoMedium, fontSize: 13, color: c.ink, fontWeight: '700' }}>Lv</Text>
      <View style={{ flexDirection: 'row', gap: 3 }}>
        {[0, 1, 2].map((i) => (
          <Pip key={i} c={c} t={t} i={i} />
        ))}
      </View>
    </View>
  );
}

function GlyphLives({ c }: { c: Palette }) {
  const t = useLoop(2400);
  const reduce = useReducedMotion();
  const ink = c.ink;
  const bg = c.bg;
  const out = useAnimatedStyle(() => ({
    backgroundColor: reduce ? 'transparent' : interpolateColor(t.get(), [0, 0.4, 0.6, 1], [ink, ink, bg, bg]),
  }));
  const life = [g.life, { borderColor: c.ink, boxShadow: `1.5px 1.5px 0 ${c.ink}` }];
  return (
    <View style={{ alignItems: 'center', gap: 8, width: 60 }}>
      <Card c={c} n={1} urgent width={60} />
      <View style={{ flexDirection: 'row', gap: 5 }}>
        <View style={[life, { backgroundColor: c.ink }]} />
        <View style={[life, { backgroundColor: c.ink }]} />
        <Animated.View style={[life, out]} />
      </View>
    </View>
  );
}

function GlyphNew({ c }: { c: Palette }) {
  const pop = useFuse(1800);
  return (
    <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-end' }}>
      <View style={g.col}>
        <Text style={[g.pts, { fontSize: 12, color: c.good }]}>+60</Text>
        <Animated.View style={pop}>
          <MiniTile t="P" size={20} c={c} />
        </Animated.View>
        <Text style={[g.tag, { color: c.ink }]}>NEW</Text>
      </View>
      <View style={[g.col, { opacity: 0.55 }]}>
        <Text style={[g.pts, { color: c.ink }]}>+5</Text>
        <MiniTile t="M" size={20} c={c} />
        <Text style={[g.tag, { color: c.ink }]}>AGAIN</Text>
      </View>
    </View>
  );
}

function ListRow({ c, t, delay }: { c: Palette; t: Tier; delay: number }) {
  const clock = useLoop(2400, true);
  const [go, setGo] = useState(delay === 0);
  useEffect(() => {
    if (delay === 0) return;
    const h = setTimeout(() => setGo(true), delay);
    return () => clearTimeout(h);
  }, [delay]);
  const line = c.line;
  const accent = c.accent;
  const bar = useAnimatedStyle(() => ({ backgroundColor: go ? interpolateColor(clock.get(), [0, 1], [line, accent]) : line }));
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <MiniTile t={t} c={c} />
      <Animated.View style={[{ width: 24, height: 3, borderRadius: 2 }, bar]} />
    </View>
  );
}

function GlyphList({ c }: { c: Palette }) {
  return (
    <View style={{ gap: 4 }}>
      <ListRow c={c} t="M" delay={0} />
      <ListRow c={c} t="P" delay={350} />
      <ListRow c={c} t="C" delay={700} />
    </View>
  );
}

function GlyphBonus({ c }: { c: Palette }) {
  return (
    <View style={{ flexDirection: 'row', gap: 5 }}>
      {[0, 1, 2].map((i) => (
        <View key={i} style={[g.dash, { borderColor: c.ink }]}>
          <Text style={{ fontFamily: Fonts.monoMedium, fontSize: 11, fontWeight: '700', color: c.ink }}>+</Text>
        </View>
      ))}
    </View>
  );
}

function GlyphTurns({ c }: { c: Palette }) {
  return (
    <View style={[g.box, { borderColor: c.ink, backgroundColor: c.surface, boxShadow: `2px 2px 0 ${c.ink}`, paddingVertical: 6 }]}>
      <Text style={{ fontFamily: Fonts.monoMedium, fontSize: 18, lineHeight: 20, color: c.ink, fontWeight: '700' }}>14</Text>
      <Text style={{ fontFamily: Fonts.monoMedium, fontSize: 8, letterSpacing: 0.5, color: c.ink }}>TURNS</Text>
    </View>
  );
}

function GlyphScore({ c }: { c: Palette }) {
  return (
    <View style={[g.msc, { borderColor: c.ink, backgroundColor: c.good, boxShadow: `2px 2px 0 ${c.ink}` }]}>
      <Text style={{ fontFamily: Fonts.monoMedium, fontSize: 16, fontWeight: '800', color: c.ink }}>+pts</Text>
    </View>
  );
}

/** onboarding.tsx GlyphCrumble: a 2×2 board slice whose idle tile shakes, greys and drops. */
function GlyphCrumble({ c }: { c: Palette }) {
  const t = useLoop(2400);
  const tick = useLoop(1800);
  const line = c.line;
  const accent = c.accent;
  const crumble = useAnimatedStyle(() => {
    const v = t.get();
    return {
      opacity: interpolate(v, [0, 0.45, 0.8, 1], [1, 1, 0.5, 0]),
      transform: [
        { translateX: interpolate(v, [0, 0.45, 0.55, 0.65, 0.8, 1], [0, 0, -1, 1, 0, 0]) },
        { translateY: interpolate(v, [0, 0.65, 0.8, 1], [0, 0, 4, 10]) },
        { rotate: `${interpolate(v, [0, 0.45, 0.55, 0.65, 0.8, 1], [0, 0, -3, 3, -6, -12])}deg` },
        { scale: interpolate(v, [0, 0.65, 0.8, 1], [1, 1, 0.9, 0.8]) },
      ],
    };
  });
  const badge = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(tick.get(), [0, 1], [line, accent]) }));
  const empty = [g.cell, { borderStyle: 'dashed' as const, borderColor: c.line, backgroundColor: c.surface }];
  const full = [g.cell, { borderColor: c.ink, backgroundColor: TierFill.N, boxShadow: `1px 1px 0 ${c.ink}` }];
  return (
    <View style={[g.bd, { borderColor: c.ink, backgroundColor: c.soft }]}>
      <Animated.View style={[full, crumble]}>
        <Animated.View style={[g.crk, { backgroundColor: c.bad }, badge]}>
          <Text style={g.crkN}>3</Text>
        </Animated.View>
      </Animated.View>
      <View style={empty} />
      <View style={empty} />
      <View style={full} />
    </View>
  );
}

/** The helpers lightbulb (.ml). */
function GlyphHelpers({ c }: { c: Palette }) {
  return (
    <View style={{ width: 34, height: 40 }}>
      <View style={[g.ray, { left: -3, backgroundColor: c.ink, transform: [{ rotate: '-18deg' }] }]} />
      <View style={[g.ray, { right: -3, backgroundColor: c.ink, transform: [{ rotate: '18deg' }] }]} />
      <View style={[g.bulb, { borderColor: c.ink, backgroundColor: TierFill.M, boxShadow: `1.5px 1.5px 0 ${c.ink}` }]} />
      <View style={[g.base, { borderColor: c.ink, backgroundColor: c.surface, boxShadow: `1.5px 1.5px 0 ${c.ink}` }]}>
        <View style={{ width: 8, height: 1.3, marginTop: 3, borderRadius: 1, backgroundColor: c.ink }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  car: { alignSelf: 'stretch' },
  slide: { alignItems: 'center', gap: 14, paddingTop: 12, paddingHorizontal: 4, paddingBottom: 4, minHeight: 200 },
  glyph: { width: 112, height: 112, padding: 14, borderWidth: 1.5, borderRadius: 4, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  text: { alignItems: 'center', gap: 6 },
  title: { fontFamily: Fonts.heavy, fontSize: 17, letterSpacing: -0.17, textAlign: 'center' },
  body: { fontSize: 14, lineHeight: 20, textAlign: 'center', maxWidth: 320 },
  // How points work (T-0716): a ruled list, what on the left, points right.
  points: { alignSelf: 'stretch', borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, marginVertical: 4 },
  pointRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, paddingVertical: 7 },
  pointWhat: { flexShrink: 1, fontSize: 14 },
  pointPts: { fontFamily: Fonts.mono, fontSize: 13 },
  nav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  arr: { width: 36, height: 36, borderWidth: 1.5, borderRadius: 3, alignItems: 'center', justifyContent: 'center' },
  dots: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 9, height: 9, borderWidth: 1.5, borderRadius: 5 },
  count: { alignSelf: 'center', marginTop: -4 },
});

const g = StyleSheet.create({
  card: { height: 16, paddingHorizontal: 3, borderWidth: 1.3, borderRadius: 3, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', overflow: 'hidden' },
  cardBar: { position: 'absolute', left: 5, top: 5, width: 28, height: 3, borderRadius: 2 },
  cardBadge: { minWidth: 14, height: 10, paddingHorizontal: 2, borderRadius: 5, alignItems: 'center', justifyContent: 'center' },
  cardN: { fontFamily: Fonts.monoMedium, fontSize: 7.5, lineHeight: 10, fontWeight: '700' },
  box: { alignItems: 'center', paddingHorizontal: 12, borderWidth: 1.5, borderRadius: 4 },
  pip: { width: 7, height: 7, borderWidth: 1.3, borderRadius: 4 },
  life: { width: 11, height: 11, borderWidth: 1.5, borderRadius: 2 },
  col: { alignItems: 'center', gap: 4 },
  pts: { fontFamily: Fonts.monoMedium, fontSize: 9, fontWeight: '700' },
  tag: { fontFamily: Fonts.monoMedium, fontSize: 7.5, letterSpacing: 0.45 },
  dash: { width: 18, height: 18, borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 2, alignItems: 'center', justifyContent: 'center' },
  msc: { paddingHorizontal: 10, paddingVertical: 5, borderWidth: 1.5, borderRadius: 3 },
  bd: { width: 46, flexDirection: 'row', flexWrap: 'wrap', gap: 2, padding: 2, borderWidth: 1.3, borderRadius: 2 },
  cell: { width: 18, height: 18, borderWidth: 1.2, borderRadius: 2 },
  crk: { position: 'absolute', top: -5, right: -5, minWidth: 12, height: 12, paddingHorizontal: 2, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  crkN: { fontFamily: Fonts.monoMedium, fontSize: 9, lineHeight: 12, fontWeight: '700', color: '#fff' },
  ray: { position: 'absolute', top: 12, width: 5, height: 1.5, borderRadius: 1, opacity: 0.55 },
  bulb: { position: 'absolute', top: 4, left: 6, width: 22, height: 22, borderWidth: 1.6, borderRadius: 11 },
  base: { position: 'absolute', top: 24, left: 11, width: 12, height: 9, borderWidth: 1.6, borderTopWidth: 0, borderBottomLeftRadius: 2, borderBottomRightRadius: 2, alignItems: 'center' },
});
