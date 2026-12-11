import { Stack, useLocalSearchParams } from 'expo-router';

import { ItemEditScreen } from '@/screens/admin/item-edit-screen';

/** One item's quick fields (runbook 4b step 4, T-0605). Admins only; the server is the gate. */
export default function AdminItemEditPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <ItemEditScreen id={String(id)} />
    </>
  );
}
