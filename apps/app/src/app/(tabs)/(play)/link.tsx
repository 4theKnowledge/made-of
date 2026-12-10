import { useLocalSearchParams } from 'expo-router';

import { LinkScreen } from '@/screens/link/link-screen';

/**
 * Link, in the Play tab's stack (T-0552): the tab bar stays, so Explore is
 * a tap away mid-game, and Back returns to Play. Today's daily, or free
 * play with `?mode=free`. LinkScreen sets the header (D20, T-0561): the
 * mode as a drop-down title, then the other game's switch chip and help.
 */
export default function LinkRoute() {
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  return <LinkScreen mode={mode === 'free' ? 'free' : 'daily'} />;
}
