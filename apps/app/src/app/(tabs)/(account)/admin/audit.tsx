import { Stack } from 'expo-router';

import { AuditScreen } from '@/screens/admin/audit-screen';

/** The admin audit log (runbook 4b step 3, T-0603). Admins only; the server is the gate. */
export default function AdminAuditPage() {
  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <AuditScreen />
    </>
  );
}
