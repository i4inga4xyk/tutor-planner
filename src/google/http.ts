import { isTauri } from "../lib/db";

export const CLIENT_ID: string = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? "";
// A "Desktop app" OAuth client secret is not confidential (it ships inside every installed app);
// Google still requires it on the token endpoint. Security comes from PKCE + the loopback redirect.
export const CLIENT_SECRET: string = import.meta.env.VITE_GOOGLE_CLIENT_SECRET ?? "";

export const SCOPES = {
  calendar: "https://www.googleapis.com/auth/calendar.app.created",
  calendarList: "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  freebusy: "https://www.googleapis.com/auth/calendar.freebusy",
  meet: "https://www.googleapis.com/auth/meetings.space.created",
  drive: "https://www.googleapis.com/auth/drive.file",
} as const;
export type Feature = keyof typeof SCOPES;

export const googleConfigured = (): boolean => !!CLIENT_ID && !!CLIENT_SECRET;
/** Google features need the desktop app (loopback sign-in, credential store, HTTP without CORS). */
export const googleAvailable = (): boolean => isTauri() && googleConfigured();

/** fetch() through Tauri's HTTP plugin (no CORS, no webview Origin header). */
export async function httpFetch(url: string, init: RequestInit = {}): Promise<Response> {
  if (!isTauri()) return fetch(url, init);
  const { fetch: tauriFetch } = await import("@tauri-apps/plugin-http");
  const headers = new Headers(init.headers);
  headers.set("Origin", ""); // an empty Origin makes the plugin drop the header entirely
  return tauriFetch(url, { ...init, headers });
}

export class GoogleError extends Error {
  constructor(
    public status: number,
    message: string,
    public reason = "",
  ) {
    super(message);
  }
  get offline(): boolean {
    return this.status === 0;
  }
}

export async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}
