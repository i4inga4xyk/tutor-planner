import { getDb } from "../lib/db";
import { DEFAULT_RECEIPT_TEMPLATE } from "../domain/receipt";

export const SETTING_DEFAULTS = {
  receipt_template: DEFAULT_RECEIPT_TEMPLATE,
  reminder_minutes: "10",
  /** "" = not connected, "ok", or "reconnect" (Google revoked access) */
  google_status: "",
  google_email: "",
  /** space-separated scopes the user granted */
  google_scopes: "",
  gcal_calendar_id: "",
  gcal_sync_token: "",
  gcal_last_sync: "",
  /** JSON: events in the Lessons calendar that could not be turned into lessons */
  gcal_unmatched: "[]",
  /** JSON: ids of the tutor's other calendars checked for busy times */
  gcal_busy_calendars: "[]",
  show_busy: "0",
  drive_folder_id: "",
  last_backup: "",
  last_backup_drive: "",
};

export type SettingKey = keyof typeof SETTING_DEFAULTS;

export async function getSetting(key: SettingKey): Promise<string> {
  const db = await getDb();
  const [r] = await db.select<{ value: string }>("SELECT value FROM settings WHERE key=?", [key]);
  return r?.value ?? SETTING_DEFAULTS[key];
}

export async function setSetting(key: SettingKey, value: string): Promise<void> {
  const db = await getDb();
  await db.execute(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    [key, value],
  );
}
