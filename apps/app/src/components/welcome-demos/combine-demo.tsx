import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { cubicBezier } from 'react-native-reanimated';

import { Text } from '@/components/text';
import { Fonts } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { useBeats } from './beats';
import { GameTile } from './tile';

/**
 * A slice of the Combine board (web: CombineBoard, `.cbboard` / `.cbc`):
 * score and level on top, two missions, then a 5x3 board. Scripted loop:
 * rock is dragged onto water and clay pops out, hydrogen onto helium makes
 * a star, the score ticks and both missions tick off, then an idle tile
 * crumbles. Real recipes from the seed.
 */

const COLS = 5;
const ROWS = 3;
const GAP = 4;
const PAD = 6;
const BORDER = 2;

type Cells = (string | null)[];
// prettier-ignore
const START: Cells = [
  'iron',  'rock',     'water',  null,   'sand',
  'salt',  'hydrogen', 'helium', 'soil', null,
  'wood',  null,       'oxygen', null,   'glass',
];

interface Move {
  from: number;
  to: number;
  makes: string;
  points: number;
}
const MOVES: Move[] = [
  { from: 1, to: 2, makes: 'clay', points: 15 },
  { from: 6, to: 7, makes: 'star', points: 25 },
];
const CRUMBLE = 4;

// Beats: 0 idle · 1 pick up · 2 drag · 3 made · 4 pick up · 5 drag · 6 made · 7 crumble · 8 hold · 9 reset.
const DURATIONS = [900, 350, 550, 1300, 350, 550, 1300, 900, 1800, 450];
const FINAL_BEAT = 8;
const BASE_SCORE = 120;

const POP = cubicBezier(0.2, 0.9, 0.3, 1.5);

/** What the board looks like at a beat. */
function frame(beat: number) {
  const cells = [...START];
  let score = BASE_SCORE;
  const done: boolean[] = [];
  MOVES.forEach((m, i) => {
    const madeAt = 3 + i * 3;
    if (beat >= madeAt) {
      cells[m.from] = null;
      cells[m.to] = m.makes;
      score += m.points;
    }
    done.push(beat >= madeAt);
  });
  if (beat >= 8) cells[CRUMBLE] = null;
  const dragIdx = beat === 1 || beat === 2 ? 0 : beat === 4 || beat === 5 ? 1 : -1;
  const drag = dragIdx >= 0 ? { move: MOVES[dragIdx], moved: beat === 2 || beat === 5 } : null;
  const popped = beat === 3 ? MOVES[0] : beat === 6 ? MOVES[1] : null;
  return { cells, score, done, drag, popped, crumbling: beat === 7 };
}

export function CombineDemo({ active }: { active: boolean }) {
  const c = useTheme();
  const [width, setWidth] = useState(0);
  const { beat, reduced } = useBeats(DURATIONS, active, FINAL_BEAT);
  const f = frame(beat === 9 ? 8 : beat);
  const cell = width ? (width - 2 * BORDER - 2 * PAD - (COLS - 1) * GAP) / COLS : 0;
  const pos = (i: number) => ({ left: PAD + (i % COLS) * (cell + GAP), top: PAD + Math.floor(i / COLS) * (cell + GAP) });
  const boardH = 2 * BORDER + 2 * PAD + ROWS * cell + (ROWS - 1) * GAP;

  return (
    <View
      style={styles.wrap}
      accessible
      accessibilityRole="image"
      accessibilityLabel="A Combine board: rock dragged onto water makes clay, hydrogen onto helium makes a star, and the score goes up.">
      <View style={styles.head}>
        <View>
          <Animated.Text
            key={f.score}
            style={[
              styles.score,
              { color: c.ink },
              !reduced && f.score !== BASE_SCORE && {
                animationName: { from: { transform: [{ scale: 1.18 }] }, to: { transform: [{ scale: 1 }] } },
                animationDuration: 380,
                animationTimingFunction: 'ease-out',
              },
            ]}>
            {f.score}
          </Animated.Text>
          <Text style={[styles.best, { color: c.muted }]}>best 340</Text>
        </View>
        <View style={[styles.level, { borderColor: c.ink, backgroundColor: c.surface }]}>
          <Text style={[styles.chipText, { color: c.ink }]}>Lv 2</Text>
          <View style={styles.pips}>
            {[0, 1, 2].map((i) => (
              <View key={i} style={[styles.pip, { borderColor: c.ink, backgroundColor: i < 1 + f.done.filter(Boolean).length ? c.ink : 'transparent' }]} />
            ))}
          </View>
        </View>
      </View>

      <View style={styles.missions}>
        {MOVES.map((m, i) => (
          <Mission key={m.makes} label={`Make ${m.makes}`} done={f.done[i]} reduced={reduced} />
        ))}
      </View>

      <Animated.View
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        style={[
          styles.board,
          {
            height: boardH || undefined,
            borderColor: c.ink,
            backgroundColor: c.soft,
            opacity: beat === 9 ? 0 : 1,
            transitionProperty: 'opacity',
            transitionDuration: reduced ? 0 : 300,
          },
        ]}>
        {cell > 0 &&
          f.cells.map((name, i) => {
            const hidden = f.drag?.move.from === i;
            const crumbling = f.crumbling && i === CRUMBLE;
            const popping = !reduced && f.popped?.to === i;
            return (
              <View key={i} style={[styles.cell, pos(i), { width: cell, height: cell }]}>
                <View style={[StyleSheet.absoluteFill, styles.empty, { borderColor: c.line, backgroundColor: `${c.surface}8C` }]} />
                {name && !hidden && (
                  <Animated.View
                    key={name}
                    style={[
                      popping && {
                        animationName: { from: { transform: [{ scale: 0.4 }] }, to: { transform: [{ scale: 1 }] } },
                        animationDuration: 420,
                        animationTimingFunction: POP,
                      },
                      crumbling && {
                        animationName: {
                          '30%': { transform: [{ translateY: 0 }, { rotate: '-6deg' }, { scale: 0.95 }], opacity: 1 },
                          to: { transform: [{ translateY: 10 }, { rotate: '12deg' }, { scale: 0.4 }], opacity: 0 },
                        },
                        animationDuration: 450,
                        animationDelay: 250,
                        animationTimingFunction: 'ease-in',
                        animationFillMode: 'forwards',
                      },
                    ]}>
                    <GameTile name={name} size={cell} />
                  </Animated.View>
                )}
                {popping && f.popped && (
                  <Animated.Text
                    style={[
                      styles.points,
                      { top: cell * 0.3, color: c.bg, backgroundColor: c.ink },
                      {
                        animationName: {
                          from: { opacity: 0, transform: [{ translateY: 0 }] },
                          '20%': { opacity: 1 },
                          to: { opacity: 0, transform: [{ translateY: -cell * 0.6 }] },
                        },
                        animationDuration: 1100,
                        animationFillMode: 'forwards',
                      },
                    ]}>
                    +{f.popped.points}
                  </Animated.Text>
                )}
              </View>
            );
          })}

        {cell > 0 && f.drag && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.dragged,
              {
                width: cell,
                height: cell,
                left: pos(f.drag.move.from).left,
                top: pos(f.drag.move.from).top,
                transform: [
                  { translateX: f.drag.moved ? pos(f.drag.move.to).left - pos(f.drag.move.from).left : 0 },
                  { translateY: f.drag.moved ? pos(f.drag.move.to).top - pos(f.drag.move.from).top : 0 },
                  { scale: 1.08 },
                ],
                transitionProperty: 'transform',
                transitionDuration: 420,
                transitionTimingFunction: 'ease-in-out',
              },
            ]}>
            <GameTile name={START[f.drag.move.from]!} size={cell} style={styles.lifted} />
            <View style={[styles.finger, { borderColor: c.accent, backgroundColor: `${c.accent}33` }]} />
          </Animated.View>
        )}
      </Animated.View>
    </View>
  );
}

function Mission({ label, done, reduced }: { label: string; done: boolean; reduced: boolean }) {
  const c = useTheme();
  return (
    <Animated.View
      key={String(done)}
      style={[
        styles.mission,
        { borderColor: c.ink, backgroundColor: c.surface },
        done && !reduced && {
          animationName: { from: { transform: [{ scale: 1.08 }] }, to: { transform: [{ scale: 1 }] } },
          animationDuration: 360,
          animationTimingFunction: 'ease-out',
        },
      ]}>
      <Text numberOfLines={1} style={[styles.chipText, { color: c.ink, flexShrink: 1 }]}>
        {label}
      </Text>
      <View style={[styles.badge, { backgroundColor: done ? c.good : c.ink }]}>
        <Text style={[styles.badgeText, { color: c.bg }]}>{done ? '✓' : '1'}</Text>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  score: { fontFamily: Fonts.monoMedium, fontSize: 30, lineHeight: 32, alignSelf: 'flex-start' },
  best: { fontFamily: Fonts.body, fontSize: 12, lineHeight: 16 },
  level: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1.5, borderRadius: 5, paddingHorizontal: 8, height: 32 },
  pips: { flexDirection: 'row', gap: 3 },
  pip: { width: 8, height: 8, borderWidth: 1.5 },
  missions: { flexDirection: 'row', gap: 6 },
  mission: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4, borderWidth: 1.5, borderRadius: 5, height: 32, paddingLeft: 8, paddingRight: 4 },
  chipText: { fontFamily: Fonts.bold, fontSize: 13, lineHeight: 16 },
  badge: { minWidth: 22, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  badgeText: { fontFamily: Fonts.monoMedium, fontSize: 11, lineHeight: 14 },
  board: { borderWidth: BORDER, borderRadius: 4 },
  cell: { position: 'absolute', alignItems: 'center', justifyContent: 'center' },
  empty: { borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 3 },
  points: { position: 'absolute', alignSelf: 'center', fontFamily: Fonts.monoMedium, fontSize: 13, lineHeight: 18, paddingHorizontal: 6, borderRadius: 4, overflow: 'hidden', zIndex: 3 },
  dragged: { position: 'absolute', zIndex: 5 },
  lifted: { boxShadow: '4px 5px 0 rgba(17,20,23,0.9)' },
  finger: { position: 'absolute', width: 30, height: 30, borderRadius: 15, borderWidth: 2, right: -6, bottom: -6 },
});
