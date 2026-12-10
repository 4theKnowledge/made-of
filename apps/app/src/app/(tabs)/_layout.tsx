import { View } from 'react-native';

import AppTabs from '@/components/app-tabs';
import { NowPlayingOverlay, NowPlayingTabs } from '@/components/now-playing-bar';

/**
 * The tabs. Every page lives in a tab's stack, games included, so the tab
 * bar is always there; the now-playing bar sits over it (T-0552). The
 * welcome cards are drawn by the root layout, above all of this.
 */
export default function TabsLayout() {
  return (
    <NowPlayingTabs>
      <View style={{ flex: 1 }}>
        <AppTabs />
        <NowPlayingOverlay />
      </View>
    </NowPlayingTabs>
  );
}
