import { Stack } from 'expo-router';

import { ItemsScreen } from '@/screens/admin/items-screen';

/** Quick item edits: search, then open one (runbook 4b step 4, T-0605). Admins only; the server is the gate. */
export default function AdminItemsPage() {
  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <ItemsScreen />
    </>
  );
}
