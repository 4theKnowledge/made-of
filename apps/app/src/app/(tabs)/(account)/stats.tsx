import { Stack } from 'expo-router';

import { StatsScreen } from '@/screens/account/stats-screen';

/** Account → Stats (T-0705), inside the account tab's stack. */
export default function StatsPage() {
  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <StatsScreen />
    </>
  );
}
