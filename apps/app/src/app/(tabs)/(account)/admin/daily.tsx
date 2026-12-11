import { Stack } from 'expo-router';

import { DailyScreen } from '@/screens/admin/daily-screen';

/** The Combine daily schedule: review, fill, reroll and regenerate days from the phone (runbook 4b step 4, T-0605). Admins only; the server is the gate. */
export default function AdminDailyPage() {
  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <DailyScreen />
    </>
  );
}
