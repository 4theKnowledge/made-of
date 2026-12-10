import { Stack } from 'expo-router';

import { RunHistoryScreen } from '@/screens/account/run-history-screen';

/** The web's /account/combine ("Run history"), inside the account tab's stack. */
export default function RunHistoryPage() {
  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <RunHistoryScreen />
    </>
  );
}
