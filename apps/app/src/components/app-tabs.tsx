import { NativeTabs } from 'expo-router/native-tabs';

import { NowPlayingAccessory, SCROLL_UNDER_TAB_BAR, USES_TAB_ACCESSORY, useBottomEntry } from '@/components/now-playing-bar';
import type { NowPlaying } from '@/lib/now-playing';

import { useTheme } from '@/hooks/use-theme';

/**
 * Native tab bar. The runbook's tabs are Play, Collection, Leaderboard and
 * Account; while the games aren't in (Phase 4), Explore takes Collection's
 * place so there's something real to browse.
 */
export default function AppTabs() {
  const c = useTheme();
  // iOS 26+: the now-playing bar in the tab bar's accessory slot (T-0552).
  const playing = useBottomEntry();
  const accessory = USES_TAB_ACCESSORY && playing && !playing.minimised ? playing : null;
  return (
    <NativeTabs
      // iOS: the system's translucent bar (glass on iOS 26), so pages show
      // through around it; Android keeps the solid surface.
      backgroundColor={SCROLL_UNDER_TAB_BAR ? undefined : c.surface}
      indicatorColor={c.soft} labelStyle={{ selected: { color: c.ink } }}>
      {accessory ? (
        <NativeTabs.BottomAccessory>
          <Accessory entry={accessory} />
        </NativeTabs.BottomAccessory>
      ) : null}
      <NativeTabs.Trigger name="(play)" disableAutomaticContentInsets>
        <NativeTabs.Trigger.Label>Play</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'gamecontroller', selected: 'gamecontroller.fill' }} md="sports_esports" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(explore)" disableAutomaticContentInsets>
        <NativeTabs.Trigger.Label>Explore</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="magnifyingglass" md="search" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(leaderboard)" disableAutomaticContentInsets>
        <NativeTabs.Trigger.Label>Leaderboard</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'trophy', selected: 'trophy.fill' }} md="emoji_events" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(account)" disableAutomaticContentInsets>
        <NativeTabs.Trigger.Label>Account</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'person.crop.circle', selected: 'person.crop.circle.fill' }} md="account_circle" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}

/** Picks the accessory's layout for where UIKit put it (two copies render). */
function Accessory({ entry }: { entry: NowPlaying }) {
  const placement = NativeTabs.BottomAccessory.usePlacement();
  return <NowPlayingAccessory entry={entry} inline={placement === 'inline'} />;
}
