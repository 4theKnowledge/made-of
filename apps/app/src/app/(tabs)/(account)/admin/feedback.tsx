import { Stack } from 'expo-router';

import { FeedbackScreen } from '@/screens/admin/feedback-screen';

/** The web's /admin/feedback inbox (T-0604). Admins only; the server is the gate. */
export default function AdminFeedbackPage() {
  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <FeedbackScreen />
    </>
  );
}
