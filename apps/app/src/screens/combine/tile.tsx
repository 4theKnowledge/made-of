import { memo, type ComponentType, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Ellipse, G, Line, Path, Polygon, Polyline, Rect } from 'react-native-svg';

import { Text } from '@/components/text';
import { Fonts, TileInk } from '@/constants/theme';
import { parsePictogram, usePictogram, type PictoNode, type PictoTag } from '@/lib/pictograms';

import type { CatalogItem } from './api';
import { cap } from './format';
import { lookShadow, useTileLook } from './look';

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
  style,
  children,
}: {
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
  const look = useTileLook();
  const art = Math.max(0, label ? size * 0.5 : size * 0.7);
  let face: ReactNode;
  if (svg) {
    face = (
      <Svg width={art} height={art} viewBox="0 0 32 32" aria-hidden>
        {renderNodes(
          ink ? recolor(parsePictogram(svg), ink) : look.ink !== TileInk ? reink(parsePictogram(svg), look.ink) : parsePictogram(svg),
        )}
      </Svg>
    );
  } else if (svg === null) {
    face = (
      <Text style={{ fontFamily: Fonts.monoMedium, color: ink ?? look.ink, fontSize: art * 0.5, lineHeight: art * 0.62 }}>
        {item.symbol ?? item.name.charAt(0).toUpperCase()}
      </Text>
    );
  } else {
    face = <View style={{ width: art, height: art }} />;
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
          backgroundColor: crumbling ? greyed(look.fill[item.tier]) : look.fill[item.tier],
          borderWidth: look.border,
          borderColor: look.ink,
          borderRadius: look.radius,
          boxShadow: lookShadow(look),
        },
        faded && styles.faded,
        crumbling && styles.crumbling,
        style,
      ]}>
      {crumbling ? <Hatch size={size} /> : null}
      {face}
      {label && (
        <Text numberOfLines={2} style={[styles.name, { color: look.ink, fontSize: font, lineHeight: font * 1.08 }]}>
          {cap(item.name)}
        </Text>
      )}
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

/** The pictogram's ink strokes in another look's ink, fills kept (T-0797). */
function reink(nodes: PictoNode[], color: string): PictoNode[] {
  return nodes.map((n) => ({
    ...n,
    props: Object.fromEntries(Object.entries(n.props).map(([k, v]) => [k, v === TileInk ? color : v])),
    children: reink(n.children, color),
  }));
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
  crumbling: { opacity: 0.6 },
  name: { fontFamily: Fonts.bold, color: TileInk, textAlign: 'center', maxWidth: '96%' },
});

/** The web's `grayscale(.85)` on a flat fill: 85% of the way to the colour's own grey. */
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
