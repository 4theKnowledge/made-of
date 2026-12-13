import { Stack } from 'expo-router';

import { KbInboxScreen } from '@/screens/admin/kb-screen';

/** The web's /admin/kb inbox (T-0740). Admins only; the server is the gate. */
export default function AdminKbPage() {
  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <KbInboxScreen />
    </>
  );
}
