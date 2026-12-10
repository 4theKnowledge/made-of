import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { Border, Fonts, TierFill, TileInk, type Tier } from '@/constants/theme';

interface Props {
  name: string;
  tier: Tier;
  symbol: string | null;
  size?: 'sm' | 'md' | 'lg';
  onPress?: () => void;
}

const SIZES = { sm: 44, md: 64, lg: 96 } as const;

/**
 * An item on its tier-coloured tile with an ink border, as on the web.
 * Shows the element symbol, or the first letter until the 32x32
 * pictograms come across (react-native-svg, Phase 4).
 */
export function ItemTile({ name, tier, symbol, size = 'md', onPress }: Props) {
  const px = SIZES[size];
  const glyph = symbol ?? name.charAt(0).toUpperCase();
  const tile = (
    <View
      style={[styles.tile, { width: px, height: px, backgroundColor: TierFill[tier] }]}
      accessibilityLabel={name}>
      <Text style={{ fontFamily: Fonts.monoMedium, color: TileInk, fontSize: px * 0.34, lineHeight: px * 0.42 }}>
        {glyph}
      </Text>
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
export function ItemChip({ name, tier, symbol, onPress }: Omit<Props, 'size'>) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={name}
      style={({ pressed }) => [styles.chip, pressed && { opacity: 0.7 }]}>
      <ItemTile name={name} tier={tier} symbol={symbol} size="sm" />
      <Text style={styles.chipName} numberOfLines={2}>
        {name.charAt(0).toUpperCase() + name.slice(1)}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tile: {
    borderWidth: Border.width,
    borderColor: TileInk,
    borderRadius: Border.radius,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: `2px 2px 0 ${TileInk}`,
  },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6, minHeight: 48 },
  chipName: { flexShrink: 1, fontFamily: Fonts.medium },
});
