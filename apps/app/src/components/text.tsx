import { Text as RNText, type TextProps } from 'react-native';

import { Fonts } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

type Variant = 'body' | 'muted' | 'title' | 'heading' | 'kicker' | 'mono' | 'link';

export function Text({ variant = 'body', style, ...props }: TextProps & { variant?: Variant }) {
  const c = useTheme();
  const base = {
    body: { fontFamily: Fonts.body, fontSize: 15, lineHeight: 22, color: c.ink },
    muted: { fontFamily: Fonts.body, fontSize: 14, lineHeight: 20, color: c.muted },
    title: { fontFamily: Fonts.heavy, fontSize: 32, lineHeight: 36, color: c.ink, letterSpacing: -0.5 },
    heading: { fontFamily: Fonts.bold, fontSize: 20, lineHeight: 26, color: c.ink },
    kicker: { fontFamily: Fonts.mono, fontSize: 11, lineHeight: 16, color: c.accent, letterSpacing: 1.2, textTransform: 'uppercase' as const },
    mono: { fontFamily: Fonts.mono, fontSize: 13, lineHeight: 18, color: c.muted },
    link: { fontFamily: Fonts.medium, fontSize: 15, lineHeight: 22, color: c.accent },
  }[variant];
  return <RNText style={[base, style]} {...props} />;
}
