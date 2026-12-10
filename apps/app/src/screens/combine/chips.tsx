import { Fragment } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { Fonts, TileInk, type Palette } from '@/constants/theme';

import type { CatalogItem } from './api';
import { cap } from './format';
import { TileFace } from './tile';

/**
 * The web's `.cbchip`: a recipe as a row of bordered chips, each a small
 * tile and its name, joined by + and =. Used by the discovery and hint
 * toasts and the detail card.
 */
export function Chip({
  item,
  colors,
  ghost,
  onPress,
}: {
  item: CatalogItem;
  colors: Palette;
  /** On a pastel toast: the chip takes the toast's ink. */
  ghost?: boolean;
  onPress?: () => void;
}) {
  const body = (
    <View
      style={[
        styles.chip,
        ghost ? { borderColor: TileInk, backgroundColor: 'rgba(255,255,255,0.35)' } : { borderColor: colors.ink, backgroundColor: colors.surface },
      ]}>
      <TileFace item={item} size={20} label={false} style={styles.ic} />
      <Text style={[styles.name, { color: ghost ? TileInk : colors.ink }]}>{cap(item.name)}</Text>
    </View>
  );
  return onPress ? (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={cap(item.name)}>
      {body}
    </Pressable>
  ) : (
    body
  );
}

export function RecipeChip({
  parts,
  out,
  items,
  colors,
  ghost,
  center,
  onItem,
}: {
  center?: boolean;
  parts: string[];
  out: string;
  items: ReadonlyMap<string, CatalogItem>;
  colors: Palette;
  ghost?: boolean;
  onItem?: (id: string) => void;
}) {
  const o = items.get(out);
  const ink = ghost ? TileInk : colors.ink;
  return (
    <View
      style={[styles.row, center && { justifyContent: 'center' }]}
      accessible
      accessibilityLabel={`${parts.map((p) => cap(items.get(p)?.name ?? '')).join(' plus ')} makes ${cap(o?.name ?? '')}`}>
      {parts.map((p, k) => {
        const it = items.get(p);
        if (!it) return null;
        return (
          <Fragment key={`${p}-${k}`}>
            {k > 0 ? <Text style={[styles.op, { color: ink }]}>+</Text> : null}
            <Chip item={it} colors={colors} ghost={ghost} onPress={onItem ? () => onItem(p) : undefined} />
          </Fragment>
        );
      })}
      {o ? (
        <>
          <Text style={[styles.op, { color: ink }]}>=</Text>
          <Chip item={o} colors={colors} ghost={ghost} />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6, rowGap: 5 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 3, borderWidth: 1.5, borderRadius: 3, paddingVertical: 2, paddingLeft: 3, paddingRight: 7 },
  ic: { borderWidth: 1.5, boxShadow: 'none' },
  name: { fontFamily: Fonts.bold, fontSize: 12.5, lineHeight: 15 },
  op: { fontFamily: Fonts.bold, fontSize: 13 },
});
