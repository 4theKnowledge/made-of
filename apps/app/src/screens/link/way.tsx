import { Fragment } from 'react';
import { StyleSheet, View } from 'react-native';

import { ItemTile } from '@/components/item-tile';
import { Text } from '@/components/text';
import { useTheme } from '@/hooks/use-theme';

import type { WayStep } from './api';

/** One shortest way, shown after giving up (the web's `.chain`). */
export function WayChain({ steps }: { steps: WayStep[] }) {
  const c = useTheme();
  return (
    <View style={styles.chain} accessibilityLabel={`One shortest way: ${steps.map((s) => s.name).join(', then ')}`}>
      {steps.map((s, i) => (
        <Fragment key={`${s.code}-${i}`}>
          <View style={styles.node}>
            <ItemTile name={s.name} tier={s.tier} symbol={s.symbol} kind={s.kind} size="sm" />
            <Text numberOfLines={2} style={styles.name}>
              {s.name}
            </Text>
          </View>
          {i < steps.length - 1 ? <Text style={[styles.arrow, { color: c.muted }]}>›</Text> : null}
        </Fragment>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  chain: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', rowGap: 10, columnGap: 4 },
  node: { width: 64, alignItems: 'center', gap: 3 },
  name: { fontSize: 11, lineHeight: 13, textAlign: 'center' },
  arrow: { fontSize: 20, marginTop: 10 },
});
// probe
