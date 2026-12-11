import { Stack } from 'expo-router';

import { ReviewScreen } from '@/screens/admin/review-screen';

/** The review queue: draft and review items, moved to live from the phone (runbook 4b step 4, T-0604). Admins only; the server is the gate. */
export default function AdminReviewPage() {
  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <ReviewScreen />
    </>
  );
}
