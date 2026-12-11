import { Stack } from 'expo-router';

import { PreviewsScreen } from '@/screens/admin/previews-screen';

/** Share and email previews, as the web's /admin/share and /admin/email (runbook 4b step 4, T-0605). Admins only; the server is the gate. */
export default function AdminPreviewsPage() {
  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <PreviewsScreen />
    </>
  );
}
