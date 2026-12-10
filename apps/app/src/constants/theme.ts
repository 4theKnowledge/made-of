/**
 * Made Of design tokens, copied from the web app's `:root` variables in
 * src/app/globals.css (light and dark). Keep the two in step until the
 * shared ui package (runbook Phase 4) generates both from one source.
 */
import { Platform } from 'react-native';

export type Tier = 'F' | 'N' | 'M' | 'C' | 'P' | 'S';

const light = {
  bg: '#F2F3EF',
  surface: '#FFFFFF',
  ink: '#111417',
  muted: '#4A4F55',
  line: '#B9BCB4',
  soft: '#E3E5DF',
  accent: '#2B3FB5',
  good: '#2C7A36',
  warn: '#9A6A08',
  bad: '#B0352B',
  /**
   * A picked segment or chip (segmented controls, day chips): ink in light,
   * as on the web; in dark a raised grey like the system control, because a
   * pale ink block glares on a dark phone screen (T-0559).
   */
  selected: '#111417',
  onSelected: '#FFFFFF',
  /** Tier text colours (--tF … --tS). */
  tierText: { F: '#5A3EAD', N: '#357030', M: '#94630A', C: '#0D6E77', P: '#B03B2F', S: '#33528F' },
};

const dark: typeof light = {
  bg: '#121416',
  surface: '#1B1E21',
  ink: '#ECEDE8',
  muted: '#A4A8A0',
  line: '#3B3F43',
  soft: '#25282B',
  accent: '#A9B6FF',
  good: '#86CC7C',
  warn: '#E6B552',
  bad: '#F38C80',
  selected: '#4A4F55',
  onSelected: '#ECEDE8',
  tierText: { F: '#B3A0F5', N: '#93D284', M: '#EDBE5E', C: '#7DD3CE', P: '#F49A85', S: '#9DB0EC' },
};

export const Colors = { light, dark };
export type Palette = typeof light;

/** Tile fills (--fF … --fS): the same pastels in both themes. */
export const TierFill: Record<Tier, string> = {
  F: '#C9B8F5',
  N: '#B5DDA4',
  M: '#F5C96B',
  C: '#9ED9D5',
  P: '#F4A38C',
  S: '#A9B8E8',
};

/** Pictogram ink: constant, because tiles are always pastel. */
export const TileInk = '#111417';

export const TierName: Record<Tier, string> = {
  F: 'Fundamental',
  N: 'Natural',
  M: 'Material',
  C: 'Component',
  P: 'Product',
  S: 'System',
};

/** Font families loaded in the root layout (expo-google-fonts names). */
export const Fonts = {
  body: 'Chivo_400Regular',
  medium: 'Chivo_500Medium',
  bold: 'Chivo_700Bold',
  heavy: 'Chivo_800ExtraBold',
  mono: 'ChivoMono_400Regular',
  monoMedium: 'ChivoMono_500Medium',
};

export const Spacing = { half: 2, one: 4, two: 8, three: 12, four: 16, five: 24, six: 32 } as const;

/** The web's ink-bordered look: 1.5px borders, small radius. */
export const Border = { width: 1.5, radius: 6 } as const;

export const MaxContentWidth = 720;
export const BottomTabInset = Platform.select({ ios: 50, android: 80 }) ?? 0;
