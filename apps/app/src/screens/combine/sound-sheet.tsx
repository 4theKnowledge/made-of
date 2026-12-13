import { BottomSheet, RNHostView } from '@expo/ui';
import { useIsFocused } from 'expo-router';
import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { AppState, Pressable, StyleSheet, Switch, useWindowDimensions, View } from 'react-native';
import Animated, { cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Ellipse, G, Line, Path, Polygon, Polyline, Rect } from 'react-native-svg';

import { Text } from '@/components/text';
import { Fonts, TierFill, TileInk, type Palette, type Tier } from '@/constants/theme';
import { haptic, type HapticEvent } from '@/lib/haptics';
import { parsePictogram, type PictoNode, type PictoTag } from '@/lib/pictograms';
import { setSetting, useSettings } from '@/lib/settings';

import { closeSoundSheet, previewPack, releaseSound, sfx, soundChoices, syncSound, useSoundSheetOpen, type MusicTrack, type Sfx, type SfxPack } from './sound';

/**
 * The web's Sound menu (SoundMenu.tsx) as a native bottom sheet (D21,
 * T-0575): "Music", six track tiles, and "Sound effects", six pack tiles,
 * each a 3-column grid of the web's `.cbsoundtile`. Tapping a track
 * switches the music at once (that is its sample) and the picked tile shows
 * a small equaliser while it plays; tapping a pack plays a placement in it,
 * as the web does. No volume slider (the phone's volume buttons) and no
 * Done button (the web's only closed the menu; every pick applies at once,
 * design spec section 2). Sized to fit a 390x844 phone's medium height.
 *
 * `SoundHost` also drives the sound's life: music plays while Combine is
 * focused and the app is in front, and fades out and pauses otherwise.
 */

/* The web's tiles: pictograms on a 32-unit grid (b body, l line, k ink), tier and copy. */
const TRACK_PICTO: Record<MusicTrack, string> = {
  piano: `<path class="l" d="M12 6v16"/><path class="b" d="M12 6c6 1 9 4 9 8l-2-1c-1-2-3-4-7-5z"/><ellipse class="k" cx="9" cy="23" rx="4" ry="3"/>`,
  chimes: `<path class="l" d="M5 6h22"/><rect class="b" x="8" y="7" width="3" height="16" rx="1"/><rect class="b" x="14.5" y="7" width="3" height="20" rx="1"/><rect class="b" x="21" y="7" width="3" height="13" rx="1"/>`,
  drift: `<path class="l" d="M3 10c3-4 6 4 9 0s6 4 9 0 6 4 8 0M3 17c3-4 6 4 9 0s6 4 9 0 6 4 8 0M3 24c3-4 6 4 9 0s6 4 9 0 6 4 8 0"/>`,
  hearth: `<path class="b" d="M16 3c2 4 6 6 6 11a6 6 0 1 1-12 0c0-3 2-4 2-7 2 1 4 0 4-4z"/><path class="l" d="M16 14c1 2 3 3 3 5"/><rect class="b" x="4" y="24" width="24" height="4" rx="1"/><path class="l" d="M8 28v1M16 28v1M24 28v1"/>`,
  rainfall: `<path class="b" d="M8 16a5 5 0 0 1 5-5 5 5 0 0 1 9 2 4 4 0 0 1 1 8H9a4 4 0 0 1-1-5z"/><path class="l" d="M11 22l-2 5M17 22l-2 5M23 22l-2 5"/>`,
  off: `<path class="b" d="M4 13h5l6-5v18l-6-5H4z"/><path class="l" d="M20 12l7 8M27 12l-7 8"/>`,
};
const TRACKS: { k: MusicTrack; name: string; tag: string; tier: Tier }[] = [
  { k: 'drift', name: 'Drift', tag: 'Slow pads', tier: 'S' },
  { k: 'hearth', name: 'Hearth', tag: 'Low & warm', tier: 'P' },
  { k: 'piano', name: 'Calm piano', tag: 'Soft & roomy', tier: 'F' },
  { k: 'rainfall', name: 'Rainfall', tag: 'Rain + chord', tier: 'C' },
  { k: 'chimes', name: 'Chimes', tag: 'A bit busier', tier: 'N' },
  { k: 'off', name: 'No music', tag: 'Silent', tier: 'M' },
];
const PACK_PICTO: Record<SfxPack, string> = {
  classic: `<path class="b" d="M4 15c0-5 6-8 12-8s12 3 12 8-6 10-12 10S4 20 4 15z"/><path class="l" d="M12 13v4M20 13v4"/>`,
  wood: `<path class="b" d="M3 11h26v10H3z"/><path class="l" d="M3 11l3-2h20l3 2M3 21l3 2h20l3-2"/><circle class="k" cx="9" cy="16" r="1.4"/><circle class="k" cx="23" cy="16" r="1.4"/>`,
  chime: `<path class="b" d="M16 5c-5 0-8 3-8 8v6l-2 2h20l-2-2v-6c0-5-3-8-8-8z"/><circle class="k" cx="16" cy="24" r="1.8"/><path class="l" d="M3 10c1-3 3-5 6-6M29 10c-1-3-3-5-6-6"/>`,
  kalimba: `<rect class="b" x="5" y="3" width="22" height="26" rx="4"/><circle class="k" cx="16" cy="7.5" r="1.6"/><path class="l" d="M8 12h16"/><path class="l" d="M10 12v8M13 12v11M16 12v13M19 12v11M22 12v8"/>`,
  glass: `<path class="b" d="M9 4h12c0 7-2 12-6 12S9 11 9 4z"/><path class="l" d="M15 16v9M10 27h10"/><path class="l" d="M24 7c1.5 1 2.4 2.6 2.4 4.4M25 3c2.6 1.6 4 4.3 4 7.6"/>`,
  off: `<path class="b" d="M4 13h5l6-5v18l-6-5H4z"/><path class="l" d="M20 12l7 8M27 12l-7 8"/>`,
};
const PACKS: { k: SfxPack; name: string; tag: string; tier: Tier }[] = [
  { k: 'classic', name: 'Classic', tag: 'Matches music', tier: 'F' },
  { k: 'wood', name: 'Wood', tag: 'Dry taps', tier: 'P' },
  { k: 'chime', name: 'Chime', tag: 'Bells & tails', tier: 'N' },
  { k: 'kalimba', name: 'Kalimba', tag: 'Soft plucks', tier: 'C' },
  { k: 'glass', name: 'Glass', tag: 'Bright & clear', tier: 'S' },
  { k: 'off', name: 'No effects', tag: 'Silent', tier: 'M' },
];

/** Mount once on the Combine screen: the sound sheet plus the music's lifecycle. */
export function SoundHost({ colors }: { colors: Palette }) {
  const settings = useSettings();
  const focused = useIsFocused();
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setForeground(s === 'active'));
    return () => sub.remove();
  }, []);
  const active = focused && foreground;
  useEffect(() => {
    syncSound(settings, active);
  }, [settings, active]);
  useEffect(
    () => () => {
      releaseSound();
      closeSoundSheet();
    },
    [],
  );
  return <SoundSheet open={useSoundSheetOpen()} onClose={closeSoundSheet} colors={colors} />;
}

function SoundSheet({ open, onClose, colors }: { open: boolean; onClose: () => void; colors: Palette }) {
  const choices = soundChoices(useSettings());
  const pick = <K extends string>(k: K, cur: K, set: () => void) => {
    if (k !== cur) haptic('pick');
    set();
  };
  const trackName = TRACKS.find((t) => t.k === choices.music)?.name ?? '';
  const packName = PACKS.find((p) => p.k === choices.sfxPack)?.name ?? '';
  // One tile width for all twelve, in whole points, from the sheet's measured content width. Until the
  // first layout lands (and if the host never gives the sheet a definite width) it comes from the window,
  // so the tiles never size themselves from their text.
  const windowW = useWindowDimensions().width;
  const [measuredW, setMeasuredW] = useState(0);
  const tileW = tileWidth(measuredW || windowW - SHEET_PAD * 2);
  return (
    <BottomSheet isPresented={open} onDismiss={onClose} containerColor={colors.surface}>
      <RNHostView matchContents={{ vertical: true }}>
        <View
          style={styles.sheet}
          onLayout={(e) => {
            const w = Math.floor(e.nativeEvent.layout.width) - SHEET_PAD * 2;
            // Never a width wider than the screen, as a pass while the sheet opens can report (T-0662).
            if (w > 0 && w <= windowW - SHEET_PAD * 2 && w !== measuredW) setMeasuredW(w);
          }}
          accessibilityLabel="Music and sound" accessibilityViewIsModal onAccessibilityEscape={onClose}>
          {choices.on ? null : (
            <View style={[styles.toggle, { borderColor: colors.ink, backgroundColor: colors.soft }]}>
              <Text style={[styles.toggleLabel, { color: colors.ink }]}>Sound</Text>
              <Switch value={false} onValueChange={(on) => setSetting('sound', on)} accessibilityLabel="Sound" trackColor={{ true: colors.accent }} />
            </View>
          )}
          <SectionHead label="Music" value={trackName} colors={colors} />
          <TileGrid
            label="Music track"
            colors={colors}
            tileW={tileW}
            value={choices.music}
            playing={choices.on && choices.music !== 'off' ? choices.music : null}
            options={TRACKS.map((t) => ({ ...t, picto: TRACK_PICTO[t.k] }))}
            onPick={(k) => pick(k, choices.music, () => setSetting('music', k))}
          />
          <SectionHead label="Sound effects" value={packName} colors={colors} style={styles.secondHead} />
          <TileGrid
            label="Sound effects pack"
            colors={colors}
            tileW={tileW}
            value={choices.sfxPack}
            playing={null}
            options={PACKS.map((p) => ({ ...p, picto: PACK_PICTO[p.k] }))}
            onPick={(k) =>
              pick(k, choices.sfxPack, () => {
                setSetting('sfxPack', k);
                // The web plays a placement in the new pack; a tap on the current one plays it too.
                previewPack(k);
              })
            }
          />
          {choices.on && choices.sfxPack !== 'off' ? <Moments colors={colors} /> : null}
        </View>
      </RNHostView>
    </BottomSheet>
  );
}

/**
 * The big moments in the current pack, with their haptics (T-0674), so a
 * player can hear what a list item or the daily's finish sounds like. A
 * repeat tap on List item climbs, as it does through a daily.
 */
const MOMENTS: { k: string; label: string; sfx: Sfx; feel: HapticEvent }[] = [
  { k: 'discover', label: 'Find', sfx: 'discover', feel: 'discovery' },
  { k: 'unlock', label: 'First find', sfx: 'unlock', feel: 'unlock' },
  { k: 'tick', label: 'List item', sfx: 'tick', feel: 'coreItem' },
  { k: 'star', label: 'Bonus ★', sfx: 'star', feel: 'bonus' },
  { k: 'mission', label: 'Mission', sfx: 'mission', feel: 'mission' },
  { k: 'complete', label: 'Daily done', sfx: 'complete', feel: 'coreComplete' },
];

function Moments({ colors }: { colors: Palette }) {
  const [step, setStep] = useState(0);
  return (
    <View style={styles.moments}>
      <Text style={[styles.k, { color: colors.ink }]} accessibilityRole="header">
        Hear the moments
      </Text>
      <View style={styles.momentRow}>
        {MOMENTS.map((m) => (
          <Pressable
            key={m.k}
            accessibilityRole="button"
            accessibilityLabel={`Play ${m.label}`}
            onPress={() => {
              sfx(m.sfx, m.sfx === 'tick' ? step : 1);
              haptic(m.feel);
              if (m.sfx === 'tick') setStep((n) => (n + 1) % 5);
            }}
            style={({ pressed }) => [styles.moment, { borderColor: colors.ink, backgroundColor: pressed ? colors.soft : colors.surface }]}>
            <Text style={[styles.momentText, { color: colors.ink }]}>{m.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** A compact section head: the web's kicker on the left, the current pick on the right. */
function SectionHead({ label, value, colors, style }: { label: string; value: string; colors: Palette; style?: object }) {
  return (
    <View style={[styles.head, style]}>
      <Text style={[styles.k, { color: colors.ink }]} accessibilityRole="header">
        {label}
      </Text>
      <Text style={[styles.kValue, { color: colors.muted }]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

function TileGrid<K extends string>({
  label,
  options,
  value,
  playing,
  onPick,
  colors,
  tileW,
}: {
  label: string;
  options: { k: K; name: string; tag: string; tier: Tier; picto: string }[];
  value: K;
  /** The tile whose music is playing (gets the equaliser). */
  playing: K | null;
  onPick: (k: K) => void;
  colors: Palette;
  /** The one tile width, whole points (tileWidth). */
  tileW: number;
}) {
  const size = { width: tileW, height: TILE_H };
  const rows: (typeof options[number] | null)[][] = [];
  for (let i = 0; i < options.length; i += COLS) {
    const row: (typeof options[number] | null)[] = options.slice(i, i + COLS);
    while (row.length < COLS) row.push(null);
    rows.push(row);
  }
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={[styles.grid, { width: tileW * COLS + GAP * (COLS - 1) }]}>
      {rows.map((row, r) => (
        <View key={r} style={styles.gridRow}>
          {row.map((o, i) =>
            o ? (
              <SoundTile key={o.k} {...o} size={size} on={o.k === value} playing={o.k === playing} colors={colors} onPress={() => onPick(o.k)} />
            ) : (
              <View key={`gap${i}`} style={[styles.cell, size]} />
            ),
          )}
        </View>
      ))}
    </View>
  );
}

/** The web's `.cbsoundtile`: 2px ink border, 3px hard shadow; picked, it's ink-filled and pressed in. */
function SoundTile({
  k,
  name,
  tag,
  tier,
  picto,
  size,
  on,
  playing,
  colors,
  onPress,
}: {
  k: string;
  name: string;
  tag: string;
  tier: Tier;
  picto: string;
  /** Every tile's one box: width from tileWidth, height TILE_H. */
  size: { width: number; height: number };
  on: boolean;
  playing: boolean;
  colors: Palette;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      accessibilityLabel={`${name}. ${tag}${playing ? '. Playing' : ''}`}
      testID={`combine-sound-${k}`}
      style={({ pressed }) => {
        const down = on || pressed;
        return [
          styles.cell,
          styles.tile,
          size,
          {
            borderColor: colors.ink,
            backgroundColor: on ? colors.selected : pressed ? colors.soft : colors.surface,
            boxShadow: `${down ? 1 : 3}px ${down ? 1 : 3}px 0 ${colors.ink}`,
            transform: [{ translateX: down ? 2 : 0 }, { translateY: down ? 2 : 0 }],
          },
        ];
      }}>
      <View style={[styles.ic, { backgroundColor: TierFill[tier] }]}>
        <Svg width={28} height={28} viewBox="0 0 32 32" aria-hidden>
          {renderNodes(parsePictogram(picto))}
        </Svg>
      </View>
      <Text style={[styles.name, { color: on ? colors.onSelected : colors.ink }]} numberOfLines={1} ellipsizeMode="tail" maxFontSizeMultiplier={LABEL_MAX_SCALE}>
        {name}
      </Text>
      <Text style={[styles.tag, { color: on ? colors.onSelected : colors.muted, opacity: on ? 0.75 : 1 }]} numberOfLines={1} ellipsizeMode="tail" maxFontSizeMultiplier={LABEL_MAX_SCALE}>
        {tag}
      </Text>
      {playing ? <Equaliser color={on ? colors.onSelected : colors.ink} /> : null}
    </Pressable>
  );
}

/** Three small bars bouncing out of step while the music plays; still under Reduce Motion. */
function Equaliser({ color }: { color: string }) {
  return (
    <View style={styles.eq} aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {[0, 1, 2].map((i) => (
        <Bar key={i} i={i} color={color} />
      ))}
    </View>
  );
}

const BAR_MS = [420, 340, 500];
const BAR_REST = [0.45, 0.8, 0.6];

function Bar({ i, color }: { i: number; color: string }) {
  const reduce = useReducedMotion();
  const h = useSharedValue(BAR_REST[i]);
  useEffect(() => {
    if (reduce) {
      h.value = BAR_REST[i];
      return;
    }
    h.value = withDelay(i * 90, withRepeat(withSequence(withTiming(1, { duration: BAR_MS[i] }), withTiming(0.3, { duration: BAR_MS[i] })), -1, true));
    return () => cancelAnimation(h);
  }, [reduce, i, h]);
  const style = useAnimatedStyle(() => ({ transform: [{ scaleY: h.value }] }));
  return <Animated.View style={[styles.bar, { backgroundColor: color }, style]} />;
}

const SHAPES: Record<PictoTag, ComponentType<any>> = { path: Path, circle: Circle, ellipse: Ellipse, rect: Rect, line: Line, polyline: Polyline, polygon: Polygon, g: G };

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

/**
 * The one tile height for all twelve: 2 border + 8 + 32 pictogram + 3 + 15 name + 3 + 13 description
 * + 8 + 2 border (height includes the border). The labels may grow with Dynamic Type up to
 * LABEL_MAX_SCALE (1.2 x 28 = 34 of the 36 left under the pictogram), so larger text sizes cap rather
 * than clip; the tile itself never changes size.
 */
const TILE_H = 86;
const LABEL_MAX_SCALE = 1.2;
const COLS = 3;
const GAP = 8;
const SHEET_PAD = 16;

/** Three equal columns from the content width, rounded down to whole points so no tile picks up a sub-point remainder. */
function tileWidth(contentW: number): number {
  return Math.max(0, Math.floor((contentW - GAP * (COLS - 1)) / COLS));
}

const styles = StyleSheet.create({
  sheet: { paddingHorizontal: SHEET_PAD, paddingTop: 16, paddingBottom: 24, gap: 8 },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1.5, borderRadius: 6, paddingVertical: 6, paddingHorizontal: 12, marginBottom: 4 },
  toggleLabel: { flex: 1, fontFamily: Fonts.bold, fontSize: 15 },
  head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  secondHead: { marginTop: 8 },
  k: { fontFamily: Fonts.monoMedium, fontSize: 11, lineHeight: 14, letterSpacing: 0.9, textTransform: 'uppercase' },
  kValue: { fontFamily: Fonts.mono, fontSize: 11, lineHeight: 14, flexShrink: 1 },
  grid: { gap: GAP, alignSelf: 'center' },
  gridRow: { flexDirection: 'row', gap: GAP },
  moments: { marginTop: 18, gap: 8 },
  momentRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  moment: { height: 32, paddingHorizontal: 10, borderRadius: 6, borderWidth: 1.5, justifyContent: 'center' },
  momentText: { fontFamily: Fonts.bold, fontSize: 13 },
  // Width and height come from `size` (one computed box), never from flex or the text: no grow, no shrink.
  cell: { flexGrow: 0, flexShrink: 0 },
  // One size for all twelve tiles; the selected tile keeps the same 2pt border, its shadow and press-in
  // are paint only (boxShadow, transform), and the equaliser is absolutely placed, so none of them move the box.
  tile: { alignItems: 'center', justifyContent: 'flex-start', gap: 3, height: TILE_H, paddingTop: 8, paddingHorizontal: 4, borderWidth: 2, borderRadius: 4, overflow: 'hidden' },
  ic: { width: 32, height: 32, borderRadius: 3, borderWidth: 1.5, borderColor: TileInk, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  name: { fontFamily: Fonts.bold, fontSize: 13, lineHeight: 15, textAlign: 'center', alignSelf: 'stretch' },
  tag: { fontFamily: Fonts.body, fontSize: 11, lineHeight: 13, textAlign: 'center', alignSelf: 'stretch' },
  eq: { position: 'absolute', top: 6, right: 6, height: 12, flexDirection: 'row', alignItems: 'flex-end', gap: 2 },
  bar: { width: 3, height: 12, borderRadius: 1, transformOrigin: 'bottom' },
});
