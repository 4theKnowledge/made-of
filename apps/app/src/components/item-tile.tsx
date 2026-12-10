import type { ComponentType, ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle, Ellipse, G, Line, Path, Polygon, Polyline, Rect } from 'react-native-svg';

import { Text } from '@/components/text';
import { Border, Fonts, TierFill, TileInk, type Tier } from '@/constants/theme';
import { parsePictogram, usePictogram, type PictoNode, type PictoTag } from '@/lib/pictograms';

interface Props {
  name: string;
  tier: Tier;
  symbol: string | null;
  /** The item's kind code: its pictogram stands in when the item has none. */
  kind?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  /** An exact edge length in points; overrides `size`. */
  px?: number;
  /** No drop shadow (the web's small `.ic` in chips). */
  flat?: boolean;
  /**
   * Just the pictogram, no tile (the web's focus card `.fpic`): elements
   * keep a white tile with an ink border, as there.
   */
  bare?: boolean;
  onPress?: () => void;
}

const SIZES = { xs: 36, sm: 44, md: 64, lg: 96 } as const;

/**
 * An item on its tier-coloured tile with an ink border, as on the web:
 * the element symbol for elements, otherwise the item's 32x32 pictogram
 * (or its kind's), and the first letter when there's neither.
 */
export function ItemTile({ name, tier, symbol, kind, size = 'md', px: exact, flat, bare, onPress }: Props) {
  const px = exact ?? SIZES[size];
  const svg = usePictogram(name, kind, symbol != null);
  // Web: `.ic svg` fills 84% of the tile inside its border; bare, the whole box.
  const art = bare ? px : (px - 2 * Border.width) * 0.84;
  let face: ReactNode = null;
  if (svg) {
    face = (
      <Svg width={art} height={art} viewBox="0 0 32 32" aria-hidden>
        {renderNodes(parsePictogram(svg))}
      </Svg>
    );
  } else if (svg === null) {
    face = (
      <Text style={{ fontFamily: Fonts.monoMedium, color: TileInk, fontSize: px * (bare ? 0.46 : 0.34), lineHeight: px * (bare ? 0.56 : 0.42) }}>
        {symbol ?? name.charAt(0).toUpperCase()}
      </Text>
    );
  }
  const tile = (
    <View
      style={[
        styles.tile,
        { width: px, height: px, backgroundColor: TierFill[tier] },
        !flat && !bare && styles.shadow,
        bare && (svg === null ? styles.bareElement : styles.bare),
      ]}
      accessibilityLabel={name}>
      {face}
    </View>
  );
  if (!onPress) return tile;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => pressed && { opacity: 0.7 }}>
      {tile}
    </Pressable>
  );
}

/** A tile with its name beside it: the chip used in item lists. */
export function ItemChip({ name, tier, symbol, kind, onPress }: Omit<Props, 'size'>) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={name}
      style={({ pressed }) => [styles.chip, pressed && { opacity: 0.7 }]}>
      <ItemTile name={name} tier={tier} symbol={symbol} kind={kind} size="sm" />
      <Text style={styles.chipName} numberOfLines={2}>
        {name.charAt(0).toUpperCase() + name.slice(1)}
      </Text>
    </Pressable>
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
    borderWidth: Border.width,
    borderColor: TileInk,
    borderRadius: Border.radius,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shadow: { boxShadow: `2px 2px 0 ${TileInk}` },
  bare: { borderWidth: 0, backgroundColor: 'transparent' },
  bareElement: { borderWidth: 2, backgroundColor: '#FFFFFF' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6, minHeight: 48 },
  chipName: { flexShrink: 1, fontFamily: Fonts.medium },
});
