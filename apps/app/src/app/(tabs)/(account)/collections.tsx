import { Stack } from 'expo-router';

import { CollectionsScreen } from '@/screens/account/collections-screen';

/** The web's /account/collections, inside the account tab's stack. */
export default function CollectionsPage() {
  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <CollectionsScreen />
    </>
  );
}
