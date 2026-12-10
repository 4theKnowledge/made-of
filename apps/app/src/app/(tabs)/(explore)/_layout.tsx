import { TabStack } from '@/components/tab-stack';

export const unstable_settings = { anchor: 'explore' };

/** The explore tab's own stack: pages open inside the tab, under the tab bar. */
export default function Layout() {
  return <TabStack root="explore" />;
}
