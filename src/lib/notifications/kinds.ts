/** Notification kinds and channels (T-0429). Client-safe: no DB imports. */

export const NOTIFICATION_KINDS = ["daily_reminder"] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** Push joins this list with T-0433. */
export const NOTIFICATION_CHANNELS = ["email"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export function isNotificationKind(v: unknown): v is NotificationKind {
  return typeof v === "string" && (NOTIFICATION_KINDS as readonly string[]).includes(v);
}

export function isNotificationChannel(v: unknown): v is NotificationChannel {
  return typeof v === "string" && (NOTIFICATION_CHANNELS as readonly string[]).includes(v);
}

export interface NotificationPref {
  kind: NotificationKind;
  channel: NotificationChannel;
  enabled: boolean;
  /** True when no explicit choice is stored and `enabled` is the default. */
  isDefault: boolean;
}
