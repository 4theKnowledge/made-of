import { Stack } from 'expo-router';

import { AdminHubScreen } from '@/screens/admin/hub-screen';

/** The admin hub, from the Admin row on Account (D16, T-0603). Admins only; the server is the gate. */
export default function AdminHubPage() {
  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <AdminHubScreen />
    </>
  );
}
