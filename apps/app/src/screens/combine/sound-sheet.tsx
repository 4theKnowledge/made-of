import { Host, Slider } from '@expo/ui';
import { useIsFocused } from 'expo-router';
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Switch, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Ellipse, G, Line, Path, Polygon, Polyline, Rect } from 'react-native-svg';

import { Text } from '@/components/text';
import { Fonts, TierFill, TileInk, type Palette, type Tier } from '@/constants/theme';
import { parsePictogram, type PictoNode, type PictoTag } from '@/lib/pictograms';
import { setSetting, useSettings } from '@/lib/settings';

import { Sheet } from './sheets';
import { closeSoundSheet, previewPack, releaseSound, setLiveVolume, soundChoices, syncSound, useSoundSheetOpen, type MusicTrack, type SfxPack } from './sound';

/**
 * The web's Sound menu (SoundMenu.tsx) as a native bottom sheet (D21,
 * T-0575): Music, six track tiles; Sound effects, four pack tiles; one
 * Volume slider. Tapping a track switches the music at once (that is its
 * sample); tapping a pack plays a placement in it, as the web does. No
 * Done button: the web's only closed the menu, and every pick applies at
 * once (design spec section 2).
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
  off: `<path class="b" d="M4 13h5l6-5v18l-6-5H4z"/><path class="l" d="M20 12l7 8M27 12l-7 8"/>`,
};
const PACKS: { k: SfxPack; name: string; tag: string; tier: Tier }[] = [
  { k: 'classic', name: 'Classic', tag: 'Matches music', tier: 'F' },
  { k: 'wood', name: 'Wood', tag: 'Dry taps', tier: 'P' },
  { k: 'chime', name: 'Chime', tag: 'Bells & tails', tier: 'N' },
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
  // The slider moves the volume live; the device store is written once it settles.
  const [volume, setVolume] = useState(choices.volume);
  const save = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!save.current) setVolume(choices.volume);
  }, [choices.volume]);
  useEffect(() => () => void (save.current && clearTimeout(save.current)), []);
  const onVolume = (v: number) => {
    const next = Math.round(v);
    setVolume(next);
    setLiveVolume(next);
    if (save.current) clearTimeout(save.current);
    save.current = setTimeout(() => {
      save.current = null;
      setSetting('volume', next);
    }, 250);
  };
  // About 640pt of content: a small phone (iPhone SE) gets a full-height sheet that scrolls.
  const short = useWindowDimensions().height < 760;
  const body = (
    <>
      {choices.on ? null : (
        <View style={[styles.toggle, { borderColor: colors.ink, backgroundColor: colors.soft }]}>
          <Text style={{ flex: 1, fontFamily: Fonts.bold, fontSize: 15, color: colors.ink }}>Sound</Text>
          <Switch value={false} onValueChange={(on) => setSetting('sound', on)} accessibilityLabel="Sound" trackColor={{ true: colors.accent }} />
        </View>
      )}
      <Text style={[styles.k, { color: colors.ink }]}>Music</Text>
      <TileGrid
        label="Music track"
        colors={colors}
        value={choices.music}
        options={TRACKS.map((t) => ({ ...t, picto: TRACK_PICTO[t.k] }))}
        onPick={(k) => setSetting('music', k)}
      />
      <Text style={[styles.k, { color: colors.ink }]}>Sound effects</Text>
      <TileGrid
        label="Sound effects pack"
        colors={colors}
        value={choices.sfxPack}
        options={PACKS.map((p) => ({ ...p, picto: PACK_PICTO[p.k] }))}
        onPick={(k) => {
          setSetting('sfxPack', k);
          // The web plays a placement in the new pack; here a tap on the current one plays it too.
          previewPack(k);
        }}
      />
      <View style={styles.vol}>
        <Text style={{ fontFamily: Fonts.bold, fontSize: 13, color: colors.ink }}>Volume</Text>
        <Host style={styles.slider} matchContents={{ vertical: true }} seedColor={colors.ink}>
          <Slider value={volume} min={0} max={100} step={1} onValueChange={onVolume} testID="combine-sound-volume" />
        </Host>
      </View>
    </>
  );
  return (
    <Sheet open={open} onClose={onClose} colors={colors} label="Music and sound" snapPoints={short ? ['full'] : undefined}>
      {short ? (
        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollBody} showsVerticalScrollIndicator={false}>
          {body}
        </ScrollView>
      ) : (
        body
      )}
    </Sheet>
  );
}

function TileGrid<K extends string>({
  label,
  options,
  value,
  onPick,
  colors,
}: {
  label: string;
  options: { k: K; name: string; tag: string; tier: Tier; picto: string }[];
  value: K;
  onPick: (k: K) => void;
  colors: Palette;
}) {
  const rows: (typeof options[number] | null)[][] = [];
  for (let i = 0; i < options.length; i += 3) {
    const row: (typeof options[number] | null)[] = options.slice(i, i + 3);
    while (row.length < 3) row.push(null);
    rows.push(row);
  }
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.grid}>
      {rows.map((row, r) => (
        <View key={r} style={styles.gridRow}>
          {row.map((o, i) =>
            o ? <SoundTile key={o.k} {...o} on={o.k === value} colors={colors} onPress={() => onPick(o.k)} /> : <View key={`gap${i}`} style={styles.cell} />,
          )}
        </View>
      ))}
    </View>
  );
}

/** The web's `.cbsoundtile`: 2px ink border, 3px hard shadow, ink fill when picked. */
function SoundTile({
  k,
  name,
  tag,
  tier,
  picto,
  on,
  colors,
  onPress,
}: {
  k: string;
  name: string;
  tag: string;
  tier: Tier;
  picto: string;
  on: boolean;
  colors: Palette;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      accessibilityLabel={`${name}. ${tag}`}
      testID={`combine-sound-${k}`}
      style={({ pressed }) => [
        styles.cell,
        styles.tile,
        {
          borderColor: colors.ink,
          backgroundColor: on ? colors.selected : colors.surface,
          boxShadow: `${pressed ? 1 : 3}px ${pressed ? 1 : 3}px 0 ${colors.ink}`,
          transform: [{ translateX: pressed ? 1 : 0 }, { translateY: pressed ? 1 : 0 }],
        },
      ]}>
      <View style={[styles.ic, { backgroundColor: TierFill[tier] }]}>
        <Svg width={34} height={34} viewBox="0 0 32 32" aria-hidden>
          {renderNodes(parsePictogram(picto))}
        </Svg>
      </View>
      <Text style={[styles.name, { color: on ? colors.onSelected : colors.ink }]}>{name}</Text>
      <Text style={[styles.tag, { color: on ? colors.onSelected : colors.muted, opacity: on ? 0.75 : 1 }]}>{tag}</Text>
    </Pressable>
  );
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

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  scrollBody: { gap: 10, paddingBottom: 12 },
  k: { fontFamily: Fonts.monoMedium, fontSize: 11, letterSpacing: 0.9, textTransform: 'uppercase' },
  grid: { gap: 10, marginBottom: 6 },
  gridRow: { flexDirection: 'row', gap: 10 },
  cell: { flex: 1, minWidth: 0 },
  tile: { alignItems: 'center', gap: 4, paddingTop: 10, paddingBottom: 8, paddingHorizontal: 6, borderWidth: 2, borderRadius: 4, minHeight: 44 },
  ic: { width: 40, height: 40, borderRadius: 3, borderWidth: 1.5, borderColor: TileInk, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  name: { fontFamily: Fonts.bold, fontSize: 13, lineHeight: 15, textAlign: 'center' },
  tag: { fontFamily: Fonts.body, fontSize: 11, lineHeight: 13, textAlign: 'center' },
  vol: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  slider: { flex: 1 },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1.5, borderRadius: 6, paddingVertical: 8, paddingHorizontal: 12 },
});
