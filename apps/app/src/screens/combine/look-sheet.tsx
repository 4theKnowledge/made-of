import { BottomSheet, RNHostView } from '@expo/ui';
import { useIsFocused } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { Fonts, type Palette } from '@/constants/theme';
import { haptic } from '@/lib/haptics';
import { setSetting } from '@/lib/settings';

import { LOOK_TIERS, LOOKS, type TileLook } from '../../../../../packages/core/src/combine/looks';
import { closeLookSheet, lookShadow, useLookSheetOpen, useTileLook } from './look';

/**
 * The Look sheet (T-0797): how Combine's tiles are drawn. One radio row per
 * look, each showing the six tiers in that look; a pick applies at once, so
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
          <View accessibilityRole="radiogroup" accessibilityLabel="Tile look" style={styles.list}>
            {LOOKS.map((look) => (
              <LookRow
                key={look.id}
                look={look}
                on={look.id === current.id}
                colors={colors}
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

/** One look: its six tier swatches as tiny tiles, its name and line; picked, ink-filled like a sound tile. */
function LookRow({ look, on, colors, onPress }: { look: TileLook; on: boolean; colors: Palette; onPress: () => void }) {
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
          styles.row,
          {
            borderColor: colors.ink,
            backgroundColor: on ? colors.selected : pressed ? colors.soft : colors.surface,
            boxShadow: `${down ? 1 : 3}px ${down ? 1 : 3}px 0 ${colors.ink}`,
            transform: [{ translateX: down ? 2 : 0 }, { translateY: down ? 2 : 0 }],
          },
        ];
      }}>
      <View style={styles.swatches} aria-hidden>
        {LOOK_TIERS.map((t) => (
          <View
            key={t}
            style={[
              styles.swatch,
              {
                backgroundColor: look.fill[t],
                borderColor: look.ink,
                borderWidth: Math.min(look.border, 2),
                borderRadius: Math.min(look.radius, 6),
                boxShadow: look.shadow ? `1.5px 1.5px 0 ${look.ink}` : lookShadow(look),
              },
            ]}>
            <Text style={[styles.swatchText, { color: look.ink }]}>{t}</Text>
          </View>
        ))}
      </View>
      <View style={styles.words}>
        <Text style={[styles.name, { color: on ? colors.onSelected : colors.ink }]} numberOfLines={1}>
          {look.name}
        </Text>
        <Text style={[styles.tag, { color: on ? colors.onSelected : colors.muted }]} numberOfLines={1}>
          {look.tag}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  sheet: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 24, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  k: { fontFamily: Fonts.monoMedium, fontSize: 11, lineHeight: 14, letterSpacing: 0.9, textTransform: 'uppercase' },
  kValue: { fontFamily: Fonts.mono, fontSize: 11, lineHeight: 14 },
  list: { gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 10, paddingHorizontal: 12, borderWidth: 2, borderRadius: 4 },
  swatches: { flexDirection: 'row', gap: 4 },
  swatch: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  swatchText: { fontFamily: Fonts.monoMedium, fontSize: 10, lineHeight: 12 },
  words: { flex: 1, minWidth: 0, gap: 1 },
  name: { fontFamily: Fonts.bold, fontSize: 15, lineHeight: 18 },
  tag: { fontSize: 12.5, lineHeight: 16 },
});
