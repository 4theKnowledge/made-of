import { deviceStore } from '@/lib/device-store';

/**
 * The endless theme last played on this device (T-0659), so "Play endless"
 * and the Combine screen with no theme go back to that run rather than
 * always Everything. The server keeps one active run per theme, so this
 * only picks which one to resume; it never starts or ends a run.
 */
const KEY = 'made-of.combine.last-endless.v1';

export const lastEndlessTheme = (): string | null => deviceStore.get(KEY) || null;

export const setLastEndlessTheme = (theme: string) => {
  if (theme && lastEndlessTheme() !== theme) deviceStore.set(KEY, theme);
};
