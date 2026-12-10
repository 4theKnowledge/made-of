import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';

import { SafeArea } from '@/components/safe-area';

/**
 * Bottom-only `SafeArea` (tab bar, home indicator, Android navigation
 * bar), plus the side edges asked for. Prefer `SafeArea` for a whole
 * screen: inside a tab's stack its top edge also clears the header.
 */
export function BottomSafeArea({
  children,
  style,
  edges,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  edges?: ('left' | 'right')[];
}) {
  return (
    <SafeArea edges={['bottom', ...(edges ?? [])]} style={style}>
      {children}
    </SafeArea>
  );
}
