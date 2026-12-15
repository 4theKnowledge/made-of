import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Text } from '@/components/text';
import { Fonts, TileInk, type Palette } from '@/constants/theme';

import type { CatalogItem } from './api';
import { cap } from './format';
import { tierStyle, useTileLook } from './look';
import { LookOverlay, TileFace } from './tile';

/** The web's `.cbmanifest` sizes: tighter at phone widths (≤420px). */
function manifestSizes(screenW: number) {
  const small = screenW <= 420;
  return { gap: small ? 6 : 8, pic: small ? 24 : 28, font: small ? 10 : 10.5, pad: small ? [6, 4, 4] : [8, 6, 6] };
}

/**
 * The web's `.cbmanifest` grid: four equal columns filling the measured
 * width. Every grid of items in Combine uses it (History, the daily list,
 * the end card), so the tiles can't drift apart.
 */
export function ManifestTiles({
  children,
  label,
  cols = 4,
  center = false,
}: {
  children: (tileW: number) => ReactNode;
  label?: string;
  /** Columns (T-0670): a short daily list takes three, so its tiles are bigger. */
  cols?: number;
  /** Centre the rows, so a short or uneven last row sits in the middle. */
  center?: boolean;
}) {
  const [w, setW] = useState(0);
  const windowW = useWindowDimensions().width;
  const { gap } = manifestSizes(windowW);
  const tileW = w > 0 ? Math.floor((w - gap * (cols - 1)) / cols) : 0;
  return (
    <View
      onLayout={(e) => {
        // In a sheet, a layout pass while it opens can report a width wider
        // than the screen: never size tiles from that (T-0662).
        const m = Math.floor(e.nativeEvent.layout.width);
        if (m > 0 && m <= windowW) setW(m);
      }}
      style={[styles.grid, { gap }, center && { justifyContent: 'center' }]}
      accessibilityRole="list"
      accessibilityLabel={label}>
      {tileW > 0 ? children(tileW) : null}
    </View>
  );
}

/** The ×N and ✓ badges are fixed-size circles: their text grows only this far with the phone's text size (T-0627). */
const BADGE_MAX_SCALE = 1.2;

/**
 * The web's `.cbmanifest-tile`: tier fill, ink border and offset shadow, the
 * pictogram with the name inside the tile under it. `count` is the ×N badge
 * (top right), `badge` the ✓ / ✗ / ★ marker (corner), `look` the web's
 * found (dimmed) and missed (dimmed, desaturated) variants.
 */
export function ManifestTile({
  item,
  width,
  colors,
  onPress,
  label,
  count = 0,
  badge = null,
  look = 'plain',
  ring = false,
  locked = false,
}: {
  item: CatalogItem;
  width: number;
  colors: Palette;
  onPress?: () => void;
  label: string;
  count?: number;
  badge?: '✓' | '✗' | '★' | null;
  look?: 'plain' | 'found' | 'missed';
  /** The tutorial's outline on the one tile to tap. */
  ring?: boolean;
  /** The tutorial's lock on the rest. */
  locked?: boolean;
}) {
  const tl = useTileLook();
  const ts = tierStyle(tl, item.tier);
  const base = manifestSizes(useWindowDimensions().width);
  // A wide tile (a short daily list's three columns, T-0670) scales its
  // pictogram, name and padding with its width; the dense grids keep theirs.
  const z =
    width >= 96
      ? { pic: Math.min(48, Math.round(width * 0.34)), font: 13, pad: [12, 8, 10] }
      : base;
  return (
    <Pressable
      disabled={!onPress || locked}
      onPress={onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={label}
      style={[
        styles.tile,
        { width, backgroundColor: ts.fill, borderColor: ts.edge, borderWidth: tl.border, borderStyle: tl.dashed ? 'dashed' : 'solid', borderRadius: tl.radius + 1, boxShadow: ts.shadow, paddingTop: z.pad[0], paddingHorizontal: z.pad[1], paddingBottom: z.pad[2] },
        look === 'found' && { opacity: 0.55 },
        look === 'missed' && { opacity: 0.45, filter: [{ saturate: 0.3 }] },
        locked && { opacity: 0.35 },
        ring && { outlineWidth: 2, outlineColor: colors.accent, outlineOffset: 2, outlineStyle: 'solid' },
      ]}>
      <LookOverlay look={tl} tier={item.tier} unit={width} />
      <TileFace item={item} size={z.pic} label={false} bare style={[styles.bare, { width: z.pic, height: z.pic }, look === 'found' && { opacity: 0.7 }]} />
      <Text numberOfLines={2} style={[styles.name, { color: ts.ink, fontSize: z.font, lineHeight: Math.round(z.font * 1.15 * 10) / 10 }, tl.mono && styles.mono, look === 'found' && { opacity: 0.7 }]}>
        {cap(item.name)}
      </Text>
      {count > 1 ? (
        <View style={styles.count} pointerEvents="none">
          <Text maxFontSizeMultiplier={BADGE_MAX_SCALE} style={styles.countText}>
            ×{count > 99 ? '99+' : count}
          </Text>
        </View>
      ) : null}
      {badge ? (
        <View
          pointerEvents="none"
          style={[
            styles.badge,
            badge === '★'
              ? { backgroundColor: colors.surface, boxShadow: `0 0 0 1.5px ${colors.ink}` }
              : { backgroundColor: badge === '✗' ? '#6a6f74' : TileInk, boxShadow: `0 0 0 1.5px ${colors.bg}` },
          ]}>
          <Text maxFontSizeMultiplier={BADGE_MAX_SCALE} style={[styles.badgeText, { color: badge === '★' ? colors.ink : '#fff' }]}>
            {badge}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/**
 * The web's ManifestGrid (T-0244). `progress` dims found items and ticks
 * them; `end` ticks found and marks missed core items ✗. The bonus row
 * carries a ★ badge instead (a missed bonus is never ✗).
 */
export function ManifestGrid({
  ids,
  found,
  items,
  colors,
  mode = 'progress',
  bonus,
  onItem,
}: {
  ids: string[];
  found: string[];
  items: ReadonlyMap<string, CatalogItem>;
  colors: Palette;
  mode?: 'progress' | 'end';
  bonus?: boolean;
  onItem?: (id: string) => void;
}) {
  const got = new Set(found);
  return (
    <ManifestTiles label={bonus ? 'Today’s bonus items' : 'Today’s find list'} cols={ids.length <= 3 ? 3 : 4} center>
      {(w) =>
        ids.map((id) => {
          const it = items.get(id);
          if (!it) return null;
          const f = got.has(id);
          const missed = !f && mode === 'end';
          return (
            <ManifestTile
              key={id}
              item={it}
              width={w}
              colors={colors}
              onPress={onItem ? () => onItem(id) : undefined}
              label={`${cap(it.name)} · ${mode === 'end' ? (f ? 'found' : bonus ? 'not found' : 'missed') : f ? 'found' : bonus ? 'bonus' : 'to find'}`}
              badge={f ? '✓' : missed && !bonus ? '✗' : bonus ? '★' : null}
              look={f && mode === 'progress' ? 'found' : missed ? 'missed' : 'plain'}
            />
          );
        })
      }
    </ManifestTiles>
  );
}

/** The web's NextDailyCountdown: "Next daily in 11m 19s", to local midnight. */
export function NextDailyCountdown({ colors, prefix = 'Next daily in' }: { colors: Palette; prefix?: string }) {
  const [ms, setMs] = useState(untilMidnight);
  useEffect(() => {
    const id = setInterval(() => setMs(untilMidnight()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <Text style={{ fontSize: 14, color: colors.ink, textAlign: 'center' }}>
      {prefix} {formatLeft(ms)}
    </Text>
  );
}

function untilMidnight() {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return next.getTime() - now.getTime();
}

function formatLeft(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${sec}s` : `${sec}s`;
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', width: '100%', marginVertical: 6 },
  tile: {
    alignItems: 'center',
    gap: 4,
    borderWidth: 1.5,
    borderColor: TileInk,
    borderRadius: 4,
    boxShadow: `2px 2px 0 ${TileInk}`,
  },
  bare: { borderWidth: 0, boxShadow: 'none', backgroundColor: 'transparent' },
  name: { fontFamily: Fonts.bold, letterSpacing: 0.1, color: TileInk, textAlign: 'center', maxWidth: '100%' },
  mono: { fontFamily: Fonts.monoMedium, textTransform: 'uppercase', letterSpacing: 0.2 },
  count: {
    position: 'absolute',
    top: 4,
    right: 4,
    minWidth: 17,
    height: 17,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: TileInk,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countText: { fontFamily: Fonts.monoMedium, fontSize: 10.5, lineHeight: 13, color: '#fff' },
  badge: {
    position: 'absolute',
    top: -6,
    right: -6,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontFamily: Fonts.monoMedium, fontSize: 11, lineHeight: 14 },
});
