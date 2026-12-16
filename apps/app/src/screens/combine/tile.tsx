import { memo, type ComponentType, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, Ellipse, G, Line, LinearGradient, Path, Pattern, Polygon, Polyline, Rect, Stop } from 'react-native-svg';

import { Text } from '@/components/text';
import { Fonts, TileInk } from '@/constants/theme';
import { parsePictogram, usePictogram, type PictoNode, type PictoTag } from '@/lib/pictograms';

import type { CatalogItem } from './api';
import { cap } from './format';
import Animated, { interpolate, useAnimatedStyle, useReducedMotion } from 'react-native-reanimated';

import { CLASSIC_LOOK, fitSize, JIGSAW_DEPTH, SIDE_E, studHeight, SIDE_N, SIDE_S, SIDE_W, jigsawEdges, jigsawPath, lookFx, mosaicLead, mosaicPanes, mosaicShades, phaseFor, tierStyle, tiltFor, useSheenClock, useTileLook, type LookTier, type TileLook } from './look';

/**
 * The face of a board tile (the web's `.cbc.full` / `.cbp`): tier fill,
 * ink border, hard shadow, the pictogram at about half size and the name
 * beneath it. Fill, ink, border, corners and shadow come from the player's
 * look (T-0797; Classic is 1.5px border, 3pt corners, 2px shadow). Pictograms load by name from the API and are cached
 * (src/lib/pictograms.ts), like every other tile in the app.
 */
export const TileFace = memo(function TileFace({
  item,
  size,
  label = true,
  faded = false,
  crumbling = false,
  ink,
  bare = false,
  classic = false,
  look: forced,
  piece = 0,
  flat = 0,
  under = false,
  join,
  fit = false,
  style,
  children,
}: {
  /** The parent frame is the tile (manifest, collection, choice cards): no pattern or mark here. */
  bare?: boolean;
  /** Draw in Classic whatever the look: a pictogram on a frame the look doesn't draw (toasts). */
  classic?: boolean;
  /** Draw in this look, not the player's (the Look sheet's samples). */
  look?: TileLook;
  /** Puzzle: the square's parity (row + column), so neighbouring pieces interlock. */
  piece?: number;
  /** Puzzle: sides on the board's edge (a side mask), drawn straight like a frame piece (T-0808). */
  flat?: number;
  /** Toy bricks: a brick sits on this one, so its studs don't show (T-0808). */
  under?: boolean;
  /**
   * The board's touching tiles (T-0808): `sides` is a side mask, `reach` half the gap. In a look
   * that joins with a lead line (Stained glass, Pixel, Toy bricks) the tile reaches across half
   * the gap on those sides with half its border, square-cornered, so two tiles share one line.
   */
  join?: { sides: number; reach: number };
  /** `size` is a slot to fit, not the tile (T-0809): a look that draws past its box (Puzzle's knobs) is drawn smaller, centred in it. */
  fit?: boolean;
  /** Draw the pictogram as an outline in this colour (the collection's not-found silhouettes). */
  ink?: string;
  item: CatalogItem;
  size: number;
  label?: boolean;
  /** The drop-preview ghost on an empty cell. */
  faded?: boolean;
  /** Crumbling on the board: grey, faded and hatched, as the web's `.cbc.crumbling`. */
  crumbling?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  const svg = usePictogram(item.name, item.kind, item.symbol != null);
  const picked = useTileLook();
  const look = forced ?? (classic ? CLASSIC_LOOK : picked);
  const ts = tierStyle(look, item.tier);
  const jig = look.shape === 'jigsaw' && !bare;
  const joins = !bare && !!join && (look.join === 'lead' || look.join === 'stack');
  const sides = joins ? join!.sides : 0;
  const reach = joins ? join!.reach : 0;
  // Bricks (T-0809): the studs stand inside the square, on a body shortened to make room;
  // a brick with one on top has no studs showing and fills its square.
  const lift = !bare && !under ? studHeight(look, size) : 0;
  const inner = fit && !bare ? fitSize(look, size) : size;
  const art = Math.max(0, label ? size * 0.5 : size * 0.7);
  let face: ReactNode;
  if (svg) {
    // In a View, so it paints over the look's overlay on web too (an absolute layer outranks a bare svg there).
    face = (
      <View>
        <Svg width={art} height={art} viewBox="0 0 32 32" aria-hidden>
          {renderNodes(
            ink
              ? recolor(parsePictogram(svg), ink)
              : ts.ink !== TileInk || ts.paper !== '#fff'
                ? reink(parsePictogram(svg), ts.ink, ts.paper, ts.fill)
                : parsePictogram(svg),
          )}
        </Svg>
      </View>
    );
  } else if (svg === null) {
    face = (
      <Text style={{ fontFamily: Fonts.monoMedium, color: ink ?? ts.ink, fontSize: art * 0.5, lineHeight: art * 0.62 }}>
        {item.symbol ?? item.name.charAt(0).toUpperCase()}
      </Text>
    );
  } else {
    face = <View style={{ width: art, height: art }} />;
  }
  if (inner !== size) {
    return (
      <View style={[styles.slot, { width: size, height: size }]}>
        <TileFace {...{ item, label, faded, crumbling, ink, bare, classic, look: forced, piece, flat, under, join, style, children }} size={inner} />
      </View>
    );
  }
  const longest = Math.max(0, ...item.name.split(/[\s-]/).map((w) => w.length));
  const font = Math.max(7, Math.min(12, size * (longest >= 10 ? 0.12 : longest >= 7 ? 0.14 : 0.165)));
  return (
    <View
      style={[
        styles.tile,
        {
          width: size,
          height: size,
          backgroundColor: crumbling ? greyed(ts.fill) : ts.fill,
          borderWidth: look.border,
          borderColor: ts.edge,
          borderStyle: look.dashed ? 'dashed' : 'solid',
          borderRadius: look.radius,
          boxShadow: ts.shadow,
        },
        // A jigsaw piece is drawn by JigsawBody, not the box (T-0806).
        jig ? styles.jigsaw : null,
        // Stickers lean, each its own way; a caller's transform (a lifted tile) replaces it, so it straightens.
        !bare && look.tilt ? { transform: [{ rotate: `${tiltFor(look, item.slug)}deg` }] } : null,
        // A jigsaw piece reaches its neighbours with its outline (JigsawBody), not its box.
        joins && !jig ? joinStyle(look, size, sides, reach, lift) : lift ? { height: size - lift, marginTop: lift } : null,
        faded && styles.faded,
        crumbling && styles.crumbling,
        style,
      ]}>
      {jig ? <JigsawBody size={size} piece={piece} flat={flat} sides={sides} reach={reach} fill={crumbling ? greyed(ts.fill) : ts.fill} look={look} faded={faded} /> : null}
      {bare ? null : <LookOverlay look={look} tier={item.tier} unit={size} seed={phaseFor(item.slug)} studs={!under} grey={crumbling} />}
      {crumbling ? <Hatch size={size} /> : null}
      {face}
      {label && (
        <Text numberOfLines={2} style={[
            styles.name,
            { color: ts.ink, fontSize: font, lineHeight: font * 1.08 },
            look.mono && { fontFamily: Fonts.monoMedium, textTransform: 'uppercase', fontSize: font * 0.86, letterSpacing: 0.2 },
          ]}>
          {cap(item.name)}
        </Text>
      )}
      {!bare && !crumbling && !faded && lookFx(look).shimmer ? <Sheen size={size} radius={look.radius} phase={phaseFor(item.slug)} /> : null}
      {children}
    </View>
  );
});

const SHAPES: Record<PictoTag, ComponentType<any>> = {
  path: Path,
  circle: Circle,
  ellipse: Ellipse,
  rect: Rect,
  line: Line,
  polyline: Polyline,
  polygon: Polygon,
  g: G,
};

/** Every ink stroke and fill in `color`, white fills left out: a silhouette. */
function recolor(nodes: PictoNode[], color: string): PictoNode[] {
  return nodes.map((n) => ({
    ...n,
    props: Object.fromEntries(
      Object.entries(n.props).map(([k, v]) => [k, v === TileInk ? color : v === '#fff' && k === 'fill' ? 'none' : v === '#fff' ? color : v]),
    ),
    children: recolor(n.children, color),
  }));
}

/**
 * A pictogram in a look's colours (T-0797, T-0799): ink lines and fills in `ink`,
 * white bodies in `paper`, and white strokes (cut-out highlights on ink) in the tile's fill.
 */
function reink(nodes: PictoNode[], ink: string, paper: string, ground: string): PictoNode[] {
  return nodes.map((n) => ({
    ...n,
    props: Object.fromEntries(
      Object.entries(n.props).map(([k, v]) => [k, v === TileInk ? ink : v === '#fff' ? (k === 'fill' ? paper : ground) : v]),
    ),
    children: reink(n.children, ink, paper, ground),
  }));
}

/**
 * A look's pattern and tier mark (T-0799), under the tile's content: Blueprint's grid and
 * corner tab, Newsprint's halftone and top band, Pixel's dither. `unit` is the tile's size,
 * which scales the mark; the overlay fills whatever box it is in (frames are not square).
 */
export function LookOverlay({ look, tier, unit, seed = 0, studs = true, grey = false }: { look: TileLook; tier: LookTier; unit: number; seed?: number; studs?: boolean; grey?: boolean }) {
  if (!look.pattern && !look.mark && !look.gradient && !look.gloss && !look.studs) return null;
  const p = look.pattern;
  const step = p === 'grid' ? Math.max(5, unit / 6) : p === 'dots' ? 4 : 3;
  const pid = `lp-${look.id}`;
  const gid = `lg-${look.id}-${tier}`;
  const tab = Math.max(8, unit * 0.34);
  const band = Math.max(3, unit * 0.1);
  const grad = look.gradient?.[tier];
  const mosaic = p === 'mosaic';
  const shades = mosaic ? mosaicShades(look.fill[tier]) : [];
  const lead = mosaic ? mosaicLead(look.fill[tier]) : '';
  const svg = (
    <Svg pointerEvents="none" width="100%" height="100%" style={StyleSheet.absoluteFill} aria-hidden>
      <Defs>
        {grad ? (
          <LinearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={grad[0]} />
            <Stop offset="1" stopColor={grad[1]} />
          </LinearGradient>
        ) : null}
        {mosaic
          ? shades.map((c, k) => (
              <LinearGradient key={k} id={`${pid}-${tier}-${k}`} x1="0" y1="0" x2="1" y2="1">
                <Stop offset="0" stopColor={shades[Math.min(4, k + 1)]} />
                <Stop offset="1" stopColor={c} />
              </LinearGradient>
            ))
          : null}
        {p && !mosaic ? (
          <Pattern id={pid} width={step} height={step} patternUnits="userSpaceOnUse">
            {p === 'grid' ? (
              <Path d={`M ${step} 0 L 0 0 0 ${step}`} fill="none" stroke={look.patternInk} strokeWidth={0.75} />
            ) : p === 'dots' ? (
              <Circle cx={step / 2} cy={step / 2} r={0.85} fill={look.patternInk} />
            ) : p === 'scanlines' ? (
              <Rect x={0} y={0} width={step} height={1} fill={look.patternInk} />
            ) : (
              <Rect x={0} y={0} width={step / 2} height={step / 2} fill={look.patternInk} />
            )}
          </Pattern>
        ) : null}
      </Defs>
      {grad ? <Rect x={0} y={0} width="100%" height="100%" fill={`url(#${gid})`} /> : null}
      {p && !mosaic ? <Rect x={0} y={0} width="100%" height="100%" fill={`url(#${pid})`} /> : null}
      {mosaic ? (
        // Panes in a 100 x 100 box stretched over the tile, each a gradient of the tier colour, leaded in a deep shade of it.
        <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
          {mosaicPanes(seed).map((pane, k) => (
            <Polygon
              key={k}
              points={pane.points.map(([x, y]) => `${x},${y}`).join(' ')}
              fill={`url(#${pid}-${tier}-${pane.shade})`}
              stroke={lead}
              strokeWidth={(100 / Math.max(unit, 20)) * 0.9}
              strokeLinejoin="round"
            />
          ))}
        </Svg>
      ) : null}
      {look.gloss ? (
        <Ellipse cx={unit * 0.28} cy={unit * 0.16} rx={unit * 0.22} ry={unit * 0.08} fill="rgba(255,255,255,0.55)" transform={`rotate(-20 ${unit * 0.28} ${unit * 0.16})`} />
      ) : null}
      {look.mark?.shape === 'tab' ? <Polygon points={`0,0 ${tab},0 0,${tab}`} fill={look.mark.color[tier]} /> : null}
      {look.mark?.shape === 'band' ? <Rect x={0} y={0} width="100%" height={band} fill={look.mark.color[tier]} /> : null}
    </Svg>
  );
  if (!look.studs || !studs) return svg;
  // Toy bricks (T-0804): two studs standing on the top edge, seen from the side, in the brick's
  // colour with the ink outline and no bottom edge, so the tile reads as a brick from the front.
  const studH = studHeight(look, unit);
  const ink = tierStyle(look, tier).edge;
  const line = Math.min(look.border, 1.5);
  return (
    <>
      {svg}
      {[0.17, 0.57].map((f) => (
        <View
          key={f}
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: -(studH + look.border),
            left: `${f * 100}%`,
            width: '26%',
            height: studH + look.border,
            // A crumbling brick's studs grey with it (T-0810).
            backgroundColor: grey ? greyed(look.fill[tier]) : look.fill[tier],
            borderColor: ink,
            borderWidth: line,
            borderBottomWidth: 0,
            borderTopLeftRadius: 2,
            borderTopRightRadius: 2,
          }}
        />
      ))}
    </>
  );
}

export function renderNodes(nodes: PictoNode[]): ReactNode[] {
  return nodes.map((n, i) => {
    const Shape = SHAPES[n.tag];
    return (
      <Shape key={i} {...n.props}>
        {n.children.length ? renderNodes(n.children) : undefined}
      </Shape>
    );
  });
}

const styles = StyleSheet.create({
  tile: {
    borderWidth: 1.5,
    borderColor: TileInk,
    borderRadius: 3,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
    boxShadow: `2px 2px 0 ${TileInk}`,
    paddingHorizontal: 2,
  },
  faded: { opacity: 0.4, boxShadow: 'none', borderStyle: 'dashed' },
  jigsaw: { backgroundColor: 'transparent', borderWidth: 0, boxShadow: 'none' },
  slot: { alignItems: 'center', justifyContent: 'center' },
  crumbling: { opacity: 0.6 },
  name: { fontFamily: Fonts.bold, color: TileInk, textAlign: 'center', maxWidth: '96%' },
});

/**
 * A Puzzle tile (T-0806): the piece's hard shadow, the piece in the tier colour and its ink
 * outline, in an SVG that reaches past the tile's box by the knob depth on every side.
 */
function JigsawBody({ size, piece, flat, sides, reach, fill, look, faded }: { size: number; piece: number; flat: number; sides: number; reach: number; fill: string; look: TileLook; faded: boolean }) {
  if (!(size > 0)) return null;
  const m = Math.ceil(size * JIGSAW_DEPTH) + look.shadow + reach + 1;
  // Joined sides (T-0809) reach half the gap, so touching pieces meet on one line.
  // Every side reaches (T-0810), so all pieces are one size and touching ones meet on a line.
  const d = jigsawPath(size, jigsawEdges(piece, flat), m, [reach, reach, reach, reach]);
  const box = size + m * 2;
  return (
    <Svg pointerEvents="none" width={box} height={box} style={{ position: 'absolute', left: -m, top: -m }} aria-hidden>
      {look.shadow && !faded ? <Path d={d} fill={look.ink} transform={`translate(${look.shadow} ${look.shadow})`} /> : null}
      <Path d={d} fill={fill} stroke={look.ink} strokeWidth={look.border} strokeLinejoin="round" strokeDasharray={faded ? '3 3' : undefined} />
    </Svg>
  );
}

/**
 * Holo's foil sheen (T-0798): a pale diagonal band sweeps the tile once per turn of the
 * shared clock, at this tile's own phase, then rests. Clipped to the tile; none with reduce motion.
 */
function Sheen({ size, radius, phase }: { size: number; radius: number; phase: number }) {
  const clock = useSheenClock();
  const still = useReducedMotion();
  const band = useAnimatedStyle(() => {
    const t = (clock.get() + phase) % 1;
    return {
      opacity: t < 0.3 ? interpolate(t, [0, 0.05, 0.25, 0.3], [0, 0.55, 0.55, 0]) : 0,
      transform: [{ translateX: interpolate(t, [0, 0.3], [-size, size], 'clamp') }, { rotate: '20deg' }],
    };
  });
  if (still) return null;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: 'hidden', borderRadius: Math.max(0, radius - 1) }]}>
      <Animated.View style={[{ position: 'absolute', top: -size * 0.25, left: size * 0.3, width: size * 0.28, height: size * 1.5, backgroundColor: 'rgba(255,255,255,0.8)' }, band]} />
    </View>
  );
}

/** The web's `grayscale(.85)` on a flat fill: 85% of the way to the colour's own grey. */
/** A joined tile's box (T-0808): wider by `reach` on each joined side, half the border there, square corners. */
/**
 * A board tile in a look that joins (T-0808, T-0810): `reach` wider on every side, so every
 * tile is one size and rows line up; half the border and square corners on joined sides, so
 * two touching tiles share one line. A brick's studs stand inside the top (`lift`).
 */
function joinStyle(look: TileLook, size: number, sides: number, reach: number, lift: number): ViewStyle {
  const n = sides & SIDE_N;
  const e = sides & SIDE_E;
  const s = sides & SIDE_S;
  const w = sides & SIDE_W;
  const bw = (joined: number) => (joined ? (look.seam ?? look.border) / 2 : look.border);
  const corner = (a: number, b: number) => (a || b ? 0 : look.radius);
  return {
    width: size + 2 * reach,
    height: size + 2 * reach - lift,
    // Negative margins keep the layout size, so the tile stays centred on its square.
    margin: -reach,
    marginTop: lift - reach,
    borderTopWidth: bw(n),
    borderRightWidth: bw(e),
    borderBottomWidth: bw(s),
    borderLeftWidth: bw(w),
    borderTopLeftRadius: corner(n, w),
    borderTopRightRadius: corner(n, e),
    borderBottomRightRadius: corner(s, e),
    borderBottomLeftRadius: corner(s, w),
  };
}

function greyed(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const mix = (c: number) => Math.round(c + (y - c) * 0.85);
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
}

/** The web's crumbling hatch: 1px ink lines every 7px at 135°, 8% ink. */
function Hatch({ size }: { size: number }) {
  const lines: ReactNode[] = [];
  for (let x = -size; x < size; x += 7) {
    lines.push(<Line key={x} x1={x} y1={0} x2={x + size} y2={size} stroke="rgba(17,20,23,0.08)" strokeWidth={1} />);
  }
  return (
    <Svg pointerEvents="none" width={size} height={size} style={StyleSheet.absoluteFill} aria-hidden>
      {lines}
    </Svg>
  );
}
