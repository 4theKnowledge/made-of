import { Stack, useLocalSearchParams } from 'expo-router';

import { NowPlayingHeaderChip } from '@/components/now-playing-bar';
import { LinkScreen } from '@/screens/link/link-screen';

/**
 * Link, in the Play tab's stack (T-0552): the tab bar stays, so Explore is
 * a tap away mid-game, and Back returns to Play. Today's daily, or free
 * play with `?mode=free`. A Combine run in progress shows as a chip on the
 * right of the header that switches to it.
 */
export default function LinkRoute() {
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  return (
    <>
      <Stack.Screen options={{ headerRight: () => <NowPlayingHeaderChip exclude="link" /> }} />
      <LinkScreen mode={mode === 'free' ? 'free' : 'daily'} />
    </>
  );
}
