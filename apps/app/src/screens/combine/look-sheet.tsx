import { useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Text } from '@/components/text';
import { Fonts, type Palette } from '@/constants/theme';
import { haptic } from '@/lib/haptics';
import { setSetting } from '@/lib/settings';

import { LOOKS, type TileLook } from '../../../../../packages/core/src/combine/looks';
import type { CatalogItem } from './api';
import { closeLookSheet, useLookSheetOpen, useTileLook } from './look';
import { COACH, Sheet } from './sheets';
import { TileFace } from './tile';

/**
 * The Look sheet (T-0797, T-0799): how Combine's tiles are drawn. A two-column
 * grid of radio cards, each showing three tiles drawn in that look; a pick applies at once, so
 * the board behind the sheet restyles as you choose. Saved on this device,
 * like the sound choices. Opened from the game menu, next to Sound.
 */
export function LookHost({ colors, onClosed }: { colors: Palette; onClosed?: () => void }) {
  const focused = useIsFocused();
  useEffect(() => () => closeLookSheet(), []);
  return (
    <LookSheet
      open={useLookSheetOpen() && focused}
      onClose={() => {
        closeLookSheet();
        // The tutorial's "Make it yours" step waits for this (T-0807).
        onClosed?.();
      }}
      colors={colors}
    />
  );
}

function LookSheet({ open, onClose, colors }: { open: boolean; onClose: () => void; colors: Palette }) {
  const current = useTileLook();
  // Two cards a row, in whole points, from the sheet's measured content width; until the first
  // layout lands it comes from the window. Never wider than the window allows (the Sound sheet's
  // T-0662 trap: a pass while the sheet opens can report more), and rows are built explicitly so
  // a fraction of a point can't wrap the grid to one column (T-0800).
  const windowW = useWindowDimensions().width;
  const [measuredW, setMeasuredW] = useState(0);
  const cardW = Math.floor(((measuredW || windowW - SHEET_PAD * 2) - GAP) / 2);
  const rows: TileLook[][] = [];
  for (let i = 0; i < LOOKS.length; i += 2) rows.push(LOOKS.slice(i, i + 2));
  return (
    // The shared content-fit sheet (T-0626): as tall as the cards, and scrolling when that is
    // taller than the screen, so every look stays reachable however many there are (T-0801).
    <Sheet open={open} onClose={onClose} colors={colors} label="Look" coach={COACH.look}>
        <View
          style={styles.body}
          onLayout={(e) => {
            const w = Math.floor(e.nativeEvent.layout.width);
            if (w > 0 && w <= windowW - SHEET_PAD * 2 && w !== measuredW) setMeasuredW(w);
          }}>
          <View style={styles.head}>
            <Text style={[styles.k, { color: colors.ink }]} accessibilityRole="header">
              Look
            </Text>
            <Text style={[styles.kValue, { color: colors.muted }]}>{current.name}</Text>
          </View>
          <View accessibilityRole="radiogroup" accessibilityLabel="Tile look" style={styles.grid}>
            {rows.map((row) => (
              <View key={row[0].id} style={styles.row}>
                {row.map((look) => (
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
            ))}
          </View>
        </View>
    </Sheet>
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
  const tile = Math.min(34, Math.floor((width - 20 - 2 * 6) / 3));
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
        {SAMPLES.map((it, i) => (
          <TileFace key={it.slug} item={it} size={tile} label={false} look={look} piece={i} fit />
        ))}
      </View>
      <Text style={[styles.name, { color: on ? colors.onSelected : colors.ink }]} numberOfLines={1}>
        {look.name}
      </Text>
      <Text style={[styles.tag, { color: on ? colors.onSelected : colors.muted }]} numberOfLines={1}>
        {look.tag}
      </Text>
    </Pressable>
  );
}

/** The shared Sheet's side padding (sheets.tsx styles.sheet). */
const SHEET_PAD = 20;
const GAP = 10;

const styles = StyleSheet.create({
  body: { gap: 10, paddingBottom: 16 },
  head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  k: { fontFamily: Fonts.monoMedium, fontSize: 11, lineHeight: 14, letterSpacing: 0.9, textTransform: 'uppercase' },
  kValue: { fontFamily: Fonts.mono, fontSize: 11, lineHeight: 14 },
  grid: { gap: GAP },
  row: { flexDirection: 'row', gap: GAP },
  // Width comes from `width` (whole points), never from flex or the text: no grow, no shrink.
  card: { flexGrow: 0, flexShrink: 0, gap: 1, paddingVertical: 8, paddingHorizontal: 10, borderWidth: 2, borderRadius: 4 },
  samples: { flexDirection: 'row', gap: 6, marginBottom: 6, paddingTop: 2 },
  name: { fontFamily: Fonts.bold, fontSize: 14, lineHeight: 17 },
  tag: { fontSize: 11.5, lineHeight: 14 },
});
