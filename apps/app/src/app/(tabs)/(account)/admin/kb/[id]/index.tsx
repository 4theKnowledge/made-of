import { Stack, useLocalSearchParams } from 'expo-router';

import { KbBatchScreen } from '@/screens/admin/kb-batch-screen';

/** One batch of KB proposals to review (T-0740). Admins only; the server is the gate. */
export default function AdminKbBatchPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <KbBatchScreen id={String(id)} />
    </>
  );
}
