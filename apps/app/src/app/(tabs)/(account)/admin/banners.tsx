import { Stack } from 'expo-router';

import { BannersScreen } from '@/screens/admin/banners-screen';

/** The web's /admin/banners (T-0604). Admins only; the server is the gate. */
export default function AdminBannersPage() {
  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <BannersScreen />
    </>
  );
}
