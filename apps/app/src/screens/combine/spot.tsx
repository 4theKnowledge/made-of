import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

import { Glow } from '@/components/glow';
import type { Palette } from '@/constants/theme';

/** The tutorial's spotlight round a zone: the accent glow (T-0649; was a
 *  ring with a ripple), drawn just outside it so nothing shifts. */
export function Spot({ on, colors: c, radius = 10, style, children }: { on: boolean; colors: Palette; radius?: number; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  return (
    <View style={style}>
      {children}
      {on ? <Glow color={c.accent} radius={radius} inset={4} blur={16} /> : null}
    </View>
  );
}
