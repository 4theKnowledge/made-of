import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { Fonts, TierFill, TileInk, type Palette } from '@/constants/theme';

import type { CatalogItem } from './api';
import { cap } from './format';
import { TileFace } from './tile';

/**
 * The web's ManifestGrid (T-0244): four columns of tier-filled tiles, a
 * pictogram over the name. `progress` dims found items and ticks them;
 * `end` ticks found and marks missed core items ✗. The bonus row carries
 * a ★ badge instead (a missed bonus is never ✗).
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
    <View style={styles.grid} accessibilityRole="list" accessibilityLabel={bonus ? 'Today’s bonus items' : 'Today’s find list'}>
      {ids.map((id) => {
        const it = items.get(id);
        if (!it) return null;
        const f = got.has(id);
        const missed = !f && mode === 'end';
        const badge = f ? '✓' : missed && !bonus ? '✗' : bonus ? '★' : null;
        return (
          <Pressable
            key={id}
            disabled={!onItem}
            onPress={() => onItem?.(id)}
            accessibilityLabel={`${cap(it.name)} · ${mode === 'end' ? (f ? 'found' : bonus ? 'not found' : 'missed') : f ? 'found' : bonus ? 'bonus' : 'to find'}`}
            style={[
              styles.tile,
              { backgroundColor: TierFill[it.tier] },
              f && mode === 'progress' && { opacity: 0.55 },
              missed && { opacity: 0.45 },
            ]}>
            <TileFace item={it} size={34} label={false} style={styles.bare} />
            <Text numberOfLines={2} style={styles.name}>
              {cap(it.name)}
            </Text>
            {badge ? (
              <View
                style={[
                  styles.badge,
                  badge === '★'
                    ? { backgroundColor: colors.surface, boxShadow: `0 0 0 1.5px ${colors.ink}` }
                    : { backgroundColor: badge === '✗' ? '#6a6f74' : TileInk, boxShadow: `0 0 0 1.5px ${colors.bg}` },
                ]}>
                <Text style={[styles.badgeText, { color: badge === '★' ? colors.ink : '#fff' }]}>{badge}</Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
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
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, width: '100%' },
  tile: {
    width: '23%',
    flexGrow: 1,
    maxWidth: '24.5%',
    alignItems: 'center',
    gap: 4,
    paddingTop: 6,
    paddingHorizontal: 4,
    paddingBottom: 4,
    borderWidth: 1.5,
    borderColor: TileInk,
    borderRadius: 4,
    boxShadow: `2px 2px 0 ${TileInk}`,
  },
  bare: { width: 34, height: 34, borderWidth: 0, boxShadow: 'none', backgroundColor: 'transparent' },
  name: { fontFamily: Fonts.bold, fontSize: 10, lineHeight: 11.5, color: TileInk, textAlign: 'center' },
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
