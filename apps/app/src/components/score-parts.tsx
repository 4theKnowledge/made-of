import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/text';
import { Border, Fonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/**
 * The score pages' parts (T-0704..T-0706, design A on the scores canvas):
 * one big number per view, tiles for the rest, and roomy rows for lists.
 * Pages use the card look (surface, ink border); inside a sheet, which is
 * already the surface, pass `inSheet` for the page colour and a line border.
 */
function Box({ inSheet, style, children }: { inSheet?: boolean; style?: object; children: ReactNode }) {
  const c = useTheme();
  return (
    <View
      style={[
        styles.box,
        inSheet ? { backgroundColor: c.bg, borderColor: c.line } : { backgroundColor: c.surface, borderColor: c.ink },
        style,
      ]}>
      {children}
    </View>
  );
}

/** A small uppercase label, accent or muted. */
export function Kicker({ children, muted }: { children: ReactNode; muted?: boolean }) {
  const c = useTheme();
  return <Text style={[styles.kicker, { color: muted ? c.muted : c.accent }]}>{children}</Text>;
}

/** The view's headline number: a kicker, the number large, a note under it. */
export function BigStat({ label, value, note, inSheet }: { label: string; value: string; note?: string; inSheet?: boolean }) {
  return (
    <Box inSheet={inSheet} style={styles.big}>
      <Kicker>{label}</Kicker>
      <Text style={styles.bigValue} accessibilityLabel={`${label}: ${value}`}>
        {value}
      </Text>
      {note ? <Text variant="muted">{note}</Text> : null}
    </Box>
  );
}

/** A secondary number; sit two or three in a `TileRow`. */
export function StatTile({ label, value, note, inSheet }: { label: string; value: string; note?: string; inSheet?: boolean }) {
  const c = useTheme();
  return (
    <Box inSheet={inSheet} style={styles.tile}>
      <Kicker muted>{label}</Kicker>
      <Text style={styles.tileValue} numberOfLines={1} adjustsFontSizeToFit accessibilityLabel={`${label}: ${value}`}>
        {value}
      </Text>
      {note ? <Text style={[styles.tileNote, { color: c.muted }]}>{note}</Text> : null}
    </Box>
  );
}

export function TileRow({ children }: { children: ReactNode }) {
  return <View style={styles.tileRow}>{children}</View>;
}

/** A card of rows with hairlines between, as ActionGroup but for read-only rows. */
export function RowGroup({ children, inSheet }: { children: ReactNode; inSheet?: boolean }) {
  return (
    <Box inSheet={inSheet} style={styles.group}>
      {children}
    </Box>
  );
}

/** A game or player row: title and a short line under it, the number on the right. */
export function ScoreRow({
  lead,
  title,
  badge,
  sub,
  value,
  first,
  me,
}: {
  /** A rank, before the title. */
  lead?: string;
  title: string;
  badge?: string;
  sub?: string;
  value: string;
  first?: boolean;
  /** The player's own row: tinted. */
  me?: boolean;
}) {
  const c = useTheme();
  return (
    <View
      accessible
      style={[
        styles.row,
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.line },
        me && { backgroundColor: `${c.accent}1F` },
      ]}>
      {lead != null && <Text style={[styles.lead, { color: c.muted }]}>{lead}</Text>}
      <View style={styles.rowText}>
        <View style={styles.titleLine}>
          <Text numberOfLines={1} style={styles.rowTitle}>
            {title}
          </Text>
          {badge ? <Text style={[styles.badge, { backgroundColor: c.accent, color: c.bg }]}>{badge}</Text> : null}
        </View>
        {sub ? <Text style={[styles.rowSub, { color: c.muted }]}>{sub}</Text> : null}
      </View>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

/** A section's heading outside its cards, as Account's Settings and More. */
export function SectionTitle({ title, right }: { title: string; right?: string }) {
  const c = useTheme();
  return (
    <View style={styles.sectionHead}>
      <Text variant="heading" accessibilityRole="header" style={{ flexShrink: 1 }}>
        {title}
      </Text>
      {right ? <Text style={{ color: c.muted, fontSize: 14, lineHeight: 20 }}>{right}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: Border.width, borderRadius: Border.radius },
  kicker: { fontFamily: Fonts.mono, fontSize: 11, lineHeight: 16, letterSpacing: 1.2, textTransform: 'uppercase' },
  big: { paddingVertical: 16, paddingHorizontal: 18, gap: 4 },
  bigValue: { fontFamily: Fonts.monoMedium, fontSize: 44, lineHeight: 50, letterSpacing: -1 },
  tile: { flex: 1, minWidth: 0, paddingVertical: 12, paddingHorizontal: 14, gap: 2 },
  tileValue: { fontFamily: Fonts.monoMedium, fontSize: 24, lineHeight: 30 },
  tileNote: { fontSize: 13, lineHeight: 18 },
  tileRow: { flexDirection: 'row', gap: Spacing.three },
  group: { overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 16, minHeight: 64 },
  lead: { fontFamily: Fonts.monoMedium, fontSize: 16, lineHeight: 22, width: 30 },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowTitle: { flexShrink: 1, fontFamily: Fonts.bold, fontSize: 16, lineHeight: 22 },
  badge: { fontFamily: Fonts.monoMedium, fontSize: 10, lineHeight: 16, letterSpacing: 0.4, textTransform: 'uppercase', paddingHorizontal: 6, borderRadius: 3, overflow: 'hidden' },
  rowSub: { fontSize: 14, lineHeight: 18 },
  rowValue: { fontFamily: Fonts.monoMedium, fontSize: 18, lineHeight: 24 },
  sectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 },
});
