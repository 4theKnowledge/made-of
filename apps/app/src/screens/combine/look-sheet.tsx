import { BottomSheet, RNHostView } from '@expo/ui';
import { useIsFocused } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Text } from '@/components/text';
import { Fonts, type Palette } from '@/constants/theme';
import { haptic } from '@/lib/haptics';
import { setSetting } from '@/lib/settings';

import { LOOKS, type TileLook } from '../../../../../packages/core/src/combine/looks';
import type { CatalogItem } from './api';
import { closeLookSheet, useLookSheetOpen, useTileLook } from './look';
import { TileFace } from './tile';

/**
 * The Look sheet (T-0797, T-0799): how Combine's tiles are drawn. A two-column
 * grid of radio cards, each showing three tiles drawn in that look; a pick applies at once, so
 * the board behind the sheet restyles as you choose. Saved on this device,
 * like the sound choices. Opened from the game menu, next to Sound.
 */
export function LookHost({ colors }: { colors: Palette }) {
  const focused = useIsFocused();
  useEffect(() => () => closeLookSheet(), []);
  return <LookSheet open={useLookSheetOpen() && focused} onClose={closeLookSheet} colors={colors} />;
}

function LookSheet({ open, onClose, colors }: { open: boolean; onClose: () => void; colors: Palette }) {
  const current = useTileLook();
  // Two cards a row, in whole points, from the window (the sheet spans it, less its padding).
  const cardW = Math.floor((useWindowDimensions().width - SHEET_PAD * 2 - GAP) / 2);
  return (
    <BottomSheet isPresented={open} onDismiss={onClose} containerColor={colors.surface}>
      <RNHostView matchContents={{ vertical: true }}>
        <View style={styles.sheet} accessibilityLabel="Look" accessibilityViewIsModal onAccessibilityEscape={onClose}>
          <View style={styles.head}>
            <Text style={[styles.k, { color: colors.ink }]} accessibilityRole="header">
              Look
            </Text>
            <Text style={[styles.kValue, { color: colors.muted }]}>{current.name}</Text>
          </View>
          <View accessibilityRole="radiogroup" accessibilityLabel="Tile look" style={styles.grid}>
            {LOOKS.map((look) => (
              <LookCard
                key={look.id}
                look={look}
                on={look.id === current.id}
                colors={colors}
                width={cardW}
                onPress={() => {
                  if (look.id !== current.id) haptic('pick');
                  setSetting('tileLook', look.id);
                }}
              />
            ))}
          </View>
        </View>
      </RNHostView>
    </BottomSheet>
  );
}

/** Three sample tiles per card: symbol tiles, so they need no pictogram fetch. */
const SAMPLES: CatalogItem[] = [
  { name: 'Iron', slug: 'iron', tier: 'F', kind: 'element', symbol: 'Fe' },
  { name: 'Water', slug: 'water', tier: 'M', kind: 'compound', symbol: 'H₂O' },
  { name: 'Carbon', slug: 'carbon', tier: 'C', kind: 'element', symbol: 'C' },
];

/** One look: three tiles drawn in it by the board's own TileFace, then its name and line; picked, ink-filled like a sound tile. */
function LookCard({ look, on, colors, width, onPress }: { look: TileLook; on: boolean; colors: Palette; width: number; onPress: () => void }) {
  const tile = Math.floor((width - 24 - 2 * 6) / 3);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      accessibilityLabel={`${look.name}. ${look.tag}`}
      testID={`combine-look-${look.id}`}
      style={({ pressed }) => {
        const down = on || pressed;
        return [
          styles.card,
          {
            width,
            borderColor: colors.ink,
            backgroundColor: on ? colors.selected : pressed ? colors.soft : colors.surface,
            boxShadow: `${down ? 1 : 3}px ${down ? 1 : 3}px 0 ${colors.ink}`,
            transform: [{ translateX: down ? 2 : 0 }, { translateY: down ? 2 : 0 }],
          },
        ];
      }}>
      <View style={styles.samples} aria-hidden>
        {SAMPLES.map((it) => (
          <TileFace key={it.slug} item={it} size={tile} label={false} look={look} />
        ))}
      </View>
      <Text style={[styles.name, { color: on ? colors.onSelected : colors.ink }]} numberOfLines={1}>
        {look.name}
      </Text>
      <Text style={[styles.tag, { color: on ? colors.onSelected : colors.muted }]} numberOfLines={2}>
        {look.tag}
      </Text>
    </Pressable>
  );
}

const SHEET_PAD = 20;
const GAP = 10;

const styles = StyleSheet.create({
  sheet: { paddingHorizontal: SHEET_PAD, paddingTop: 16, paddingBottom: 24, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  k: { fontFamily: Fonts.monoMedium, fontSize: 11, lineHeight: 14, letterSpacing: 0.9, textTransform: 'uppercase' },
  kValue: { fontFamily: Fonts.mono, fontSize: 11, lineHeight: 14 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  card: { flexGrow: 0, flexShrink: 0, gap: 2, padding: 10, paddingTop: 12, borderWidth: 2, borderRadius: 4 },
  samples: { flexDirection: 'row', gap: 6, marginBottom: 8, paddingRight: 2 },
  name: { fontFamily: Fonts.bold, fontSize: 15, lineHeight: 18 },
  tag: { fontSize: 12, lineHeight: 15, minHeight: 30 },
});
