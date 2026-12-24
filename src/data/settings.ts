import { getDb } from "../lib/db";
import { DEFAULT_RECEIPT_TEMPLATE } from "../domain/receipt";

export const SETTING_DEFAULTS = {
  receipt_template: DEFAULT_RECEIPT_TEMPLATE,
  reminder_minutes: "10",
  backup_dir: "",
  gcal_calendar_id: "",
  gcal_sync_token: "",
  gcal_last_sync: "",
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
