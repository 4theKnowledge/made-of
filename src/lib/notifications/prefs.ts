import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_KINDS,
  type NotificationChannel,
  type NotificationKind,
  type NotificationPref,
} from "./kinds";

/**
 * Default for a player with no stored choice (decision D1). While testing,
 * daily reminder emails are opt-out: on unless the player turns them off.
 * Before public launch (T-0434), store explicit rows for existing players
 * and set DAILY_REMINDER_DEFAULT_ON=0 so new sign-ups start opted out.
 */
export function defaultEnabled(kind: NotificationKind, channel: NotificationChannel): boolean {
  if (kind === "daily_reminder" && channel === "email") {
    return process.env.DAILY_REMINDER_DEFAULT_ON !== "0";
  }
  return false;
}

export async function getPrefs(userId: string): Promise<NotificationPref[]> {
  const rows = await getDb()
    .select()
    .from(schema.notificationPrefs)
    .where(eq(schema.notificationPrefs.userId, userId));
  const out: NotificationPref[] = [];
  for (const kind of NOTIFICATION_KINDS) {
    for (const channel of NOTIFICATION_CHANNELS) {
      const row = rows.find((r) => r.kind === kind && r.channel === channel);
      out.push({
        kind,
        channel,
        enabled: row ? row.enabled : defaultEnabled(kind, channel),
        isDefault: !row,
      });
    }
  }
  return out;
}

export async function setPref(
  userId: string,
  kind: NotificationKind,
  channel: NotificationChannel,
  enabled: boolean,
): Promise<void> {
  await getDb()
    .insert(schema.notificationPrefs)
    .values({ userId, kind, channel, enabled })
    .onConflictDoUpdate({
      target: [
        schema.notificationPrefs.userId,
        schema.notificationPrefs.kind,
        schema.notificationPrefs.channel,
      ],
      set: { enabled, updatedAt: sql`now()` },
    });
}

export async function setTimezone(userId: string, timezone: string): Promise<void> {
  await getDb()
    .update(schema.authUser)
    .set({ timezone })
    .where(and(eq(schema.authUser.id, userId), sql`${schema.authUser.timezone} is distinct from ${timezone}`));
}
