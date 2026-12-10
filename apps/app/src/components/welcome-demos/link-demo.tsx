import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { Text } from '@/components/text';
import { Fonts, TierFill, TileInk } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { useBeats } from './beats';
import { demoItem } from './items';
import { GameTile } from './tile';

/**
 * A slice of the Link screen (web: LinkBoard): the puzzle bar with moves
 * against par and start → goal, then the current item's bowtie with its
 * neighbours grouped by link type. Scripted loop over a FIXED teaching
 * puzzle, wheat → flour → bread → sandwich (real made-from links in the
 * seed), never the daily: daily answers stay on the server.
 */

interface Group {
  label: string;
  items: string[];
}
interface Step {
  item: string;
  takes: Group[];
  leads: Group[];
  /** The neighbour tapped next (on the right: what it goes into). */
  next?: string;
}

const START = 'wheat';
const GOAL = 'sandwich';
const PAR = 3;
const STEPS: Step[] = [
  { item: 'wheat', takes: [{ label: 'Evolved from', items: ['grass'] }], leads: [{ label: 'Goes into', items: ['flour', 'straw', 'soy sauce'] }], next: 'flour' },
  {
    item: 'flour',
    takes: [
      { label: 'Made from', items: ['wheat'] },
      { label: 'Made with', items: ['mill'] },
    ],
    leads: [{ label: 'Goes into', items: ['bread', 'cake', 'pasta'] }],
    next: 'bread',
  },
  {
    item: 'bread',
    takes: [
      { label: 'Made from', items: ['flour', 'water', 'yeast', 'salt'] },
      { label: 'Made with', items: ['oven'] },
    ],
    leads: [{ label: 'Goes into', items: ['sandwich'] }],
    next: 'sandwich',
  },
  { item: 'sandwich', takes: [{ label: 'Made from', items: ['bread', 'cheese', 'butter'] }], leads: [] },
];

// Beats: (look, tap) per step, then solved, then reset.
const DURATIONS = [1100, 650, 1100, 650, 1100, 650, 2600, 450];
const FINAL_BEAT = 6;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function LinkDemo({ active }: { active: boolean }) {
  const c = useTheme();
  const { beat, reduced } = useBeats(DURATIONS, active, FINAL_BEAT);
  const shown = beat === 7 ? 6 : beat;
  const at = Math.min(Math.floor(shown / 2), STEPS.length - 1);
  const step = STEPS[at];
  const tapping = shown % 2 === 1 && shown < 6 ? step.next : undefined;
  const solved = shown >= 6;
  const path = STEPS.slice(0, at + 1).map((s) => s.item);

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel="A game of Link: from wheat to sandwich in three moves, through flour and bread."
      style={styles.wrap}>
      <Animated.View
        style={{ opacity: beat === 7 ? 0 : 1, transitionProperty: 'opacity', transitionDuration: reduced ? 0 : 300, gap: 10 }}>
        <View style={[styles.bar, { borderColor: c.ink, backgroundColor: c.surface, boxShadow: `3px 3px 0 ${c.ink}` }]}>
          <View style={styles.barTop}>
            <Text style={[styles.mode, { color: c.muted }]}>FREE PLAY</Text>
            {solved ? (
              <Text style={[styles.count, { color: c.good }]}>
                Solved <Text style={[styles.countNum, { color: c.good }]}>{at}</Text> moves · par {PAR}
              </Text>
            ) : (
              <Text style={[styles.count, { color: c.muted }]}>
                <Text style={[styles.countNum, { color: c.ink }]}>{at}</Text> {at === 1 ? 'move' : 'moves'}{'  '}
                <Text style={[styles.countNum, { color: c.ink }]}>{PAR}</Text> par
              </Text>
            )}
          </View>
          <View style={styles.ends}>
            <EndChip name={START} />
            <Text style={[styles.arrow, { color: c.ink }]}>⟶</Text>
            <EndChip name={GOAL} good={solved} />
          </View>
          <View style={styles.path}>
            {path.map((name, i) => (
              <View key={name} style={styles.pathStep}>
                {i > 0 && <View style={[styles.pathLine, { backgroundColor: c.accent }]} />}
                <Animated.View
                  style={
                    !reduced && i > 0 && i === path.length - 1
                      ? { animationName: { from: { opacity: 0, transform: [{ scale: 0.5 }] }, to: { opacity: 1, transform: [{ scale: 1 }] } }, animationDuration: 320 }
                      : undefined
                  }>
                  <GameTile name={name} size={22} label={false} />
                </Animated.View>
              </View>
            ))}
          </View>
        </View>

        <Animated.View
          key={step.item}
          style={[
            styles.bowtie,
            !reduced && {
              animationName: { from: { opacity: 0, transform: [{ translateX: 14 }] }, to: { opacity: 1, transform: [{ translateX: 0 }] } },
              animationDuration: 320,
              animationTimingFunction: 'ease-out',
            },
          ]}>
          <View style={styles.sides}>
            <Text style={[styles.side, { color: c.muted }]}>← WHAT IT TAKES</Text>
            <Text style={[styles.side, { color: c.muted }]}>WHAT IT LEADS TO →</Text>
          </View>
          <View style={styles.cols}>
            <View style={styles.col}>
              {step.takes.map((g) => (
                <GroupView key={g.label} group={g} align="right" />
              ))}
            </View>
            <View style={styles.centreCol}>
              <Centre name={step.item} />
            </View>
            <View style={styles.col}>
              {step.leads.map((g) => (
                <GroupView key={g.label} group={g} align="left" tapping={tapping} />
              ))}
              {step.leads.length === 0 && <Text style={[styles.groupLabel, { color: c.good, textAlign: 'left' }]}>THE GOAL</Text>}
            </View>
          </View>
        </Animated.View>
      </Animated.View>
    </View>
  );
}

function EndChip({ name, good }: { name: string; good?: boolean }) {
  const c = useTheme();
  return (
    <View style={[styles.endChip, { borderColor: good ? c.good : c.ink, backgroundColor: c.surface }]}>
      <GameTile name={name} size={22} label={false} />
      <Text style={[styles.endName, { color: c.ink }]}>{name}</Text>
    </View>
  );
}

function GroupView({ group, align, tapping }: { group: Group; align: 'left' | 'right'; tapping?: string }) {
  const c = useTheme();
  return (
    <View style={styles.group}>
      <Text style={[styles.groupLabel, { color: c.muted, textAlign: align }]}>{group.label.toUpperCase()}</Text>
      {group.items.map((name) => {
        const on = tapping === name;
        return (
          <View
            key={name}
            style={[
              styles.chip,
              { borderColor: on ? c.accent : c.ink, backgroundColor: on ? c.soft : c.surface },
            ]}>
            <GameTile name={name} size={20} label={false} />
            <Text numberOfLines={1} style={[styles.chipName, { color: c.ink }]}>
              {name}
            </Text>
            {on && (
              <Animated.View
                style={[
                  styles.finger,
                  { borderColor: c.accent, backgroundColor: `${c.accent}33` },
                  {
                    animationName: { from: { opacity: 0, transform: [{ scale: 1.6 }] }, to: { opacity: 1, transform: [{ scale: 1 }] } },
                    animationDuration: 260,
                    animationTimingFunction: 'ease-out',
                  },
                ]}
              />
            )}
          </View>
        );
      })}
    </View>
  );
}

function Centre({ name }: { name: string }) {
  const it = demoItem(name);
  return (
    <View style={[styles.centre, { backgroundColor: TierFill[it.tier] }]}>
      <GameTile name={name} size={52} label={false} style={styles.centreArt} />
      <Text numberOfLines={1} style={styles.centreName}>
        {cap(name)}
      </Text>
      <View style={styles.tag}>
        <Text style={styles.tagText}>{it.kind.toUpperCase()}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { minHeight: 380 },
  bar: { borderWidth: 1.5, borderRadius: 6, padding: 12, gap: 10 },
  barTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  mode: { fontFamily: Fonts.mono, fontSize: 11, letterSpacing: 1.2 },
  count: { fontFamily: Fonts.body, fontSize: 12, lineHeight: 18 },
  countNum: { fontFamily: Fonts.monoMedium, fontSize: 16 },
  ends: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  arrow: { fontSize: 18 },
  endChip: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1.5, borderRadius: 4, paddingHorizontal: 6, height: 34 },
  endName: { fontFamily: Fonts.bold, fontSize: 14 },
  path: { flexDirection: 'row', alignItems: 'center', minHeight: 26 },
  pathStep: { flexDirection: 'row', alignItems: 'center' },
  pathLine: { width: 16, height: 2 },
  bowtie: { gap: 6 },
  sides: { flexDirection: 'row', justifyContent: 'space-between' },
  side: { fontFamily: Fonts.mono, fontSize: 9, letterSpacing: 0.8 },
  cols: { flexDirection: 'row', gap: 8, alignItems: 'center', minHeight: 212 },
  col: { flex: 1, gap: 8 },
  centreCol: { width: 104, alignItems: 'center' },
  group: { gap: 4 },
  groupLabel: { fontFamily: Fonts.mono, fontSize: 9, letterSpacing: 0.8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1.5, borderRadius: 3, paddingHorizontal: 5, height: 30 },
  chipName: { fontFamily: Fonts.medium, fontSize: 11, flexShrink: 1 },
  finger: { position: 'absolute', right: 4, width: 22, height: 22, borderRadius: 11, borderWidth: 2 },
  centre: {
    width: 104,
    borderWidth: 1.5,
    borderColor: TileInk,
    borderRadius: 3,
    boxShadow: `3px 3px 0 ${TileInk}`,
    alignItems: 'center',
    paddingVertical: 12,
    gap: 6,
  },
  centreArt: { borderWidth: 0, boxShadow: 'none', backgroundColor: 'transparent' },
  centreName: { fontFamily: Fonts.heavy, fontSize: 17, color: TileInk },
  tag: { backgroundColor: TileInk, borderRadius: 2, paddingHorizontal: 5, paddingVertical: 1 },
  tagText: { fontFamily: Fonts.mono, fontSize: 9, color: '#FFFFFF', letterSpacing: 0.6 },
});
