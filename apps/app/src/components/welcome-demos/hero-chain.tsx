import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { cubicBezier } from 'react-native-reanimated';
import Svg, { Defs, G, LinearGradient, Path, Polygon, Rect, Stop } from 'react-native-svg';

import { Fonts } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { useBeats } from './beats';
import { GameTile } from './tile';

/**
 * The web home's hero chain (src/components/home/HeroChain.horizontal.tsx),
 * fitted to a phone: big bang to smartphone in seven stages. The big bang
 * fans out into the first atoms, then each stage's inputs converge on what
 * they make, the era shows above, and the camera
 * steps on to the next column, then the whole thing loops. Motion runs on
 * the UI thread (Reanimated CSS transitions); reduced motion shows the
 * finished chain at its last stage.
 */

interface Stage {
  id: string;
  era: string;
  inputs: string[];
  /** One output converges (most stages); several fan out (the big bang). */
  outputs: string[];
}

/**
 * The web's CHAIN_DEFS (src/app/page.tsx), from the big bang: it fans out
 * into the first atoms, then hydrogen and helium make a star (lithium
 * drops away), and on to the smartphone. Every edge is a made-from link in
 * the seed.
 */
const STAGES: Stage[] = [
  { id: 'first-atoms', era: '13.8 bya · the first atoms', inputs: ['big bang'], outputs: ['hydrogen', 'helium', 'lithium'] },
  { id: 'first-stars', era: '~13.6 bya · the first stars', inputs: ['hydrogen', 'helium'], outputs: ['star'] },
  { id: 'stardust', era: 'stars forge the elements', inputs: ['silicon', 'oxygen', 'iron'], outputs: ['rock'] },
  { id: 'earth', era: 'a cooling planet', inputs: ['rock', 'quartz', 'water'], outputs: ['sand'] },
  { id: 'glassmaking', era: '~3500 bce · the first glass', inputs: ['sand', 'soda ash', 'limestone'], outputs: ['glass'] },
  { id: 'screen', era: 'the modern display', inputs: ['glass', 'plastic', 'copper wire'], outputs: ['screen'] },
  { id: 'phone', era: 'and finally…', inputs: ['screen', 'microchip', 'battery'], outputs: ['smartphone'] },
];

// Phone geometry: a 64pt tile on a 76pt pitch, columns joined by 56pt beams.
const TILE = 64;
const PITCH = 76;
const COL_W = 72;
const GAP_W = 56;
const TRACK_H = 3 * PITCH;
const TRUNK_X = 0.55;
const STEP = COL_W + GAP_W;

// The web's pacing: the pan starts while the beam is still drawing.
const PAN_MS = 900;
const PAN_START_OFFSET_MS = 250;
const KICKOFF_MS = 450;
const RESET_PAN_MS = 650;
const EASE_IN_OUT = cubicBezier(0.65, 0, 0.35, 1);
const POP = cubicBezier(0.2, 1.2, 0.3, 1);

interface Column {
  items: {
    key: string;
    name: string;
    isFinal: boolean;
    /** Dims once this column is revealed: it sat out the next stage (lithium). */
    fadeAt?: number;
  }[];
  isFinal: boolean;
}
interface Edge {
  fromCol: number;
  fromSlot: number;
  toCol: number;
  toSlot: number;
}

/**
 * The web's flattening, generalised for a fan-out stage: a stage whose
 * inputs are already in the last output column reuses it (adding any that
 * aren't), and only the stage's own inputs get beams.
 */
function flatten(stages: Stage[]) {
  const columns: Column[] = [];
  const edges: Edge[] = [];
  const eras: Record<number, string> = {};
  stages.forEach((stage, si) => {
    const prevCol = columns.length - 1;
    const prev = prevCol >= 0 ? columns[prevCol] : null;
    const reuses = !!prev?.isFinal && prev.items.some((it) => it.name === stage.inputs[0]);
    let inputsCol: number;
    if (reuses && prev) {
      stage.inputs.forEach((name, i) => {
        if (!prev.items.some((it) => it.name === name)) prev.items.push({ key: `${stage.id}-sib-${i}`, name, isFinal: false });
      });
      inputsCol = prevCol;
    } else {
      columns.push({ items: stage.inputs.map((name, i) => ({ key: `${stage.id}-in-${i}`, name, isFinal: false })), isFinal: false });
      inputsCol = columns.length - 1;
      if (si > 0 && prev?.isFinal) {
        stage.inputs.forEach((_, slot) => edges.push({ fromCol: prevCol, fromSlot: 0, toCol: inputsCol, toSlot: slot }));
      }
    }
    columns.push({
      items: stage.outputs.map((name, i) => ({ key: `${stage.id}-out-${i}`, name, isFinal: true })),
      isFinal: true,
    });
    const finalCol = columns.length - 1;
    columns[inputsCol].items.forEach((it, slot) => {
      if (!stage.inputs.includes(it.name)) {
        it.fadeAt = finalCol;
        return;
      }
      stage.outputs.forEach((_, out) => edges.push({ fromCol: inputsCol, fromSlot: slot, toCol: finalCol, toSlot: out }));
    });
    eras[finalCol] = stage.era;
  });
  return { columns, edges, eras };
}

const FLAT = flatten(STAGES);
const N = FLAT.columns.length;
const TRACK_W = N * COL_W + (N - 1) * GAP_W;

/** Beats 0..N-1 reveal column b and pan to it; beat N fades out and glides home. */
const DURATIONS = [
  KICKOFF_MS + PAN_MS,
  ...Array.from({ length: N - 2 }, () => PAN_START_OFFSET_MS + PAN_MS),
  3200,
  RESET_PAN_MS + 350,
];
const FINAL_BEAT = N - 1;

const SUMMARY =
  STAGES.map((s) => `${s.inputs.join(' and ')} ${s.outputs.length > 1 ? 'make' : 'become'} ${s.outputs.join(', ')}`).join('; ') + '.';

const slotY = (i: number, n: number) => (TRACK_H - n * PITCH) / 2 + i * PITCH + PITCH / 2;

export function HeroChain({ active }: { active: boolean }) {
  const c = useTheme();
  const [width, setWidth] = useState(0);
  const { beat, reduced } = useBeats(DURATIONS, active, FINAL_BEAT);
  const resetting = beat === N;
  const revealed = resetting ? -1 : beat;
  const camCol = resetting ? 0 : beat;
  const camX = width / 2 - (camCol * STEP + COL_W / 2);
  const ms = (n: number) => (reduced ? 0 : n);

  // The era of the newest stage on screen; the first stage's while it builds.
  let era = revealed >= 0 ? STAGES[0].era : undefined;
  for (let ci = revealed; ci >= 0; ci--) {
    if (FLAT.eras[ci]) {
      era = FLAT.eras[ci];
      break;
    }
  }

  return (
    <View accessible accessibilityRole="image" accessibilityLabel={`From the first atoms to a smartphone: ${SUMMARY}`}>
      <View style={styles.eraRow}>
        {era && (
          <Animated.Text
            key={era}
            numberOfLines={1}
            style={[
              styles.era,
              { color: c.muted },
              !reduced && {
                animationName: { from: { opacity: 0, transform: [{ translateY: 4 }] }, to: { opacity: 1, transform: [{ translateY: 0 }] } },
                animationDuration: 400,
                animationDelay: 150,
                animationFillMode: 'both',
              },
            ]}>
            {era}
          </Animated.Text>
        )}
      </View>
      <View style={styles.viewport} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        {width > 0 && (
          <Animated.View
            style={[
              styles.track,
              {
                transform: [{ translateX: camX }],
                transitionProperty: 'transform',
                transitionDuration: ms(resetting ? RESET_PAN_MS : PAN_MS),
                transitionDelay: ms(resetting ? 0 : PAN_START_OFFSET_MS),
                transitionTimingFunction: EASE_IN_OUT,
              },
            ]}>
            {FLAT.columns.map((col, ci) => (
              <ColumnView key={ci} col={col} ci={ci} revealed={revealed} ms={ms} />
            ))}
            {FLAT.columns.slice(0, -1).map((_, ci) => (
              <Beams key={`b${ci}`} ci={ci} seen={ci + 1 <= revealed} ms={ms} />
            ))}
          </Animated.View>
        )}
        <EdgeFade side="left" color={c.bg} />
        <EdgeFade side="right" color={c.bg} />
      </View>
    </View>
  );
}

function ColumnView({ col, ci, revealed, ms }: { col: Column; ci: number; revealed: number; ms: (n: number) => number }) {
  const n = col.items.length;
  const seen = ci <= revealed;
  return (
    <>
      {col.items.map((it, i) => (
        <Animated.View
          key={it.key}
          style={[
            styles.slot,
            {
              left: ci * STEP + (COL_W - TILE) / 2,
              top: slotY(i, n) - TILE / 2,
              opacity: !seen ? 0 : it.fadeAt !== undefined && revealed >= it.fadeAt ? 0.3 : 1,
              transform: it.isFinal ? [{ scale: seen ? 1 : 0.8 }] : [{ translateY: seen ? 0 : 4 }],
              transitionProperty: ['opacity', 'transform'],
              transitionDuration: ms(it.isFinal ? 500 : 450),
              transitionDelay: ms(seen ? (it.isFinal ? 300 + i * 80 : i * 80) : 0),
              transitionTimingFunction: it.isFinal ? POP : 'ease-out',
            },
          ]}>
          <GameTile name={it.name} size={TILE} />
        </Animated.View>
      ))}
    </>
  );
}

/** The beams from column `ci` to the next: convergence, fan-out or straight, as on the web. */
function Beams({ ci, seen, ms }: { ci: number; seen: boolean; ms: (n: number) => number }) {
  const c = useTheme();
  const edges = FLAT.edges.filter((e) => e.fromCol === ci);
  const fromN = FLAT.columns[ci].items.length;
  const toN = FLAT.columns[ci + 1].items.length;
  const W = GAP_W;
  const tx = Math.round(W * TRUNK_X);
  const lines: string[] = [];
  const heads: number[] = [];
  const targets = [...new Set(edges.map((e) => e.toSlot))];
  const sources = [...new Set(edges.map((e) => e.fromSlot))];
  if (targets.length === 1 && sources.length > 1) {
    // Convergence: each source to the trunk, one trunk, one beam into the target.
    const ys = sources.map((s) => slotY(s, fromN));
    const ty = slotY(targets[0], toN);
    ys.forEach((y) => lines.push(`M 0 ${y} L ${tx} ${y}`));
    lines.push(`M ${tx} ${Math.min(...ys, ty)} L ${tx} ${Math.max(...ys, ty)}`, `M ${tx} ${ty} L ${W} ${ty}`);
    heads.push(ty);
  } else if (sources.length === 1 && targets.length > 1) {
    // Fan-out: one source to the trunk, a beam into each target.
    const sy = slotY(sources[0], fromN);
    const ys = targets.map((t) => slotY(t, toN));
    lines.push(`M 0 ${sy} L ${tx} ${sy}`, `M ${tx} ${Math.min(...ys, sy)} L ${tx} ${Math.max(...ys, sy)}`);
    ys.forEach((y) => {
      lines.push(`M ${tx} ${y} L ${W} ${y}`);
      heads.push(y);
    });
  } else {
    edges.forEach((e) => {
      const y1 = slotY(e.fromSlot, fromN);
      const y2 = slotY(e.toSlot, toN);
      lines.push(Math.abs(y1 - y2) < 0.5 ? `M 0 ${y1} L ${W} ${y1}` : `M 0 ${y1} L ${tx} ${y1} L ${tx} ${y2} L ${W} ${y2}`);
      heads.push(y2);
    });
  }
  return (
    <Animated.View
      style={[
        styles.beams,
        {
          left: ci * STEP + COL_W,
          opacity: seen ? 0.85 : 0,
          transitionProperty: 'opacity',
          transitionDuration: ms(400),
        },
      ]}>
      <Svg width={W} height={TRACK_H}>
        <G>
          {lines.map((d, i) => (
            <Path key={i} d={d} stroke={c.accent} strokeWidth={1.5} fill="none" strokeLinecap="square" />
          ))}
          {heads.map((y, i) => (
            <Polygon key={`h${i}`} points={`${W - 7},${y - 3.5} ${W},${y} ${W - 7},${y + 3.5}`} fill={c.accent} />
          ))}
        </G>
      </Svg>
    </Animated.View>
  );
}

function EdgeFade({ side, color }: { side: 'left' | 'right'; color: string }) {
  const id = `fade-${side}`;
  return (
    <View pointerEvents="none" style={[styles.fade, side === 'left' ? { left: 0 } : { right: 0 }]}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id={id} x1={side === 'left' ? 0 : 1} y1={0} x2={side === 'left' ? 1 : 0} y2={0}>
            <Stop offset={0} stopColor={color} stopOpacity={1} />
            <Stop offset={1} stopColor={color} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  eraRow: { height: 22, alignItems: 'center', justifyContent: 'center' },
  era: { fontFamily: Fonts.mono, fontSize: 11, letterSpacing: 0.6, textTransform: 'lowercase' },
  viewport: { height: TRACK_H + 8, overflow: 'hidden', justifyContent: 'center' },
  track: { position: 'absolute', left: 0, top: 4, width: TRACK_W, height: TRACK_H },
  slot: { position: 'absolute', width: TILE, height: TILE },
  beams: { position: 'absolute', top: 0, width: GAP_W, height: TRACK_H },
  fade: { position: 'absolute', top: 0, bottom: 0, width: 36 },
});
