import type { ComponentType, ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Ellipse, G, Line, Path, Polygon, Polyline, Rect } from 'react-native-svg';

import { Text } from '@/components/text';
import { Fonts, TierFill, TileInk } from '@/constants/theme';
import { parsePictogram, usePictogram, type PictoNode, type PictoTag } from '@/lib/pictograms';

import { demoItem } from './items';

/**
 * A tile in the games' board style (the web's `.cbc.full`): tier fill,
 * 1.5px dark outline, 2px hard shadow, the pictogram at about half size and
 * the name in bold beneath it, inside the tile. ItemTile has no inside
 * label, so the welcome demos draw this one; same pictogram source.
 */
export function GameTile({
  name,
  size,
  label = true,
  style,
}: {
  name: string;
  size: number;
  label?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const it = demoItem(name);
  const svg = usePictogram(it.name, it.kind, it.symbol != null);
  const art = label ? size * 0.5 : size * 0.72;
  let face: ReactNode = null;
  if (svg) {
    face = (
      <Svg width={art} height={art} viewBox="0 0 32 32" aria-hidden>
        {renderNodes(parsePictogram(svg))}
      </Svg>
    );
  } else if (svg === null) {
    face = (
      <Text style={{ fontFamily: Fonts.monoMedium, color: TileInk, fontSize: art * 0.5, lineHeight: art * 0.62 }}>
        {it.symbol ?? it.name.charAt(0).toUpperCase()}
      </Text>
    );
  } else {
    face = <View style={{ width: art, height: art }} />;
  }
  const longest = Math.max(...it.name.split(/[\s-]/).map((w) => w.length));
  const font = Math.max(7, Math.min(12, size * (longest > 9 ? 0.12 : longest > 6 ? 0.14 : 0.16)));
  return (
    <View
      style={[styles.tile, { width: size, height: size, backgroundColor: TierFill[it.tier] }, style]}
      accessibilityLabel={it.name}>
      {face}
      {label && (
        <Text numberOfLines={2} style={[styles.name, { fontSize: font, lineHeight: font * 1.08 }]}>
          {it.name.charAt(0).toUpperCase() + it.name.slice(1)}
        </Text>
      )}
    </View>
  );
}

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

function renderNodes(nodes: PictoNode[]): ReactNode[] {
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
  name: { fontFamily: Fonts.bold, color: TileInk, textAlign: 'center', maxWidth: '96%' },
});
