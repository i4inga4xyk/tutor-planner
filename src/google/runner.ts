// Runs Google work in the background: calendar sync every minute, shortly after any change in
// the app, and when the window gets focus; a daily backup. Exposes a small status store for the UI.
import { useSyncExternalStore } from "react";
import { getSetting, setSetting } from "../data/settings";
import { changed, onChanged } from "../lib/useData";
import { grantedFeatures, signIn } from "./auth";
import { listCalendars, invalidateBusy } from "./busy";
import { autoBackup } from "./backup";
import { googleCalendarApi } from "./calendarApi";
import { GoogleError, googleAvailable } from "./http";
import { isTauri } from "../lib/db";
import { reportError } from "../lib/errors";
import { syncCalendar } from "./sync";

export type SyncPhase = "off" | "idle" | "syncing" | "offline" | "reconnect" | "error";

export interface SyncState {
  phase: SyncPhase;
  lastSync: string;
  error?: string;
  progress?: [number, number];
}

let state: SyncState = { phase: "off", lastSync: "" };
const listeners = new Set<() => void>();
const set = (s: Partial<SyncState>) => {
  const next = { ...state, ...s };
  const same = (Object.keys(next) as (keyof SyncState)[]).every((k) =>
    k === "progress" ? String(next.progress) === String(state.progress) : next[k] === state[k]);
  if (same) return;
  state = next;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
export const useSyncState = (): SyncState => useSyncExternalStore(subscribe, () => state);
/** True when Google is connected and usable — components that only need this don't re-render on progress. */
export const useGoogleOn = (): boolean =>
  useSyncExternalStore(subscribe, () => state.phase !== "off" && state.phase !== "reconnect");

let running: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let ownChange = false;

export async function syncNow(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await runOnce();
    } while (again);
  })().finally(() => (running = null));
  return running;
}

async function runOnce(): Promise<void> {
  if (!googleAvailable()) return set({ phase: "off" });
  const status = await getSetting("google_status");
  if (status !== "ok") return set({ phase: status === "reconnect" ? "reconnect" : "off" });
  if (!(await grantedFeatures()).calendar)
    return set({ phase: "error", error: "Calendar access wasn't allowed. Reconnect and tick all the boxes." });
  set({ phase: "syncing", error: undefined });
  try {
    let shown = 0;
    const r = await syncCalendar(googleCalendarApi, (done, total) => {
      // Show progress only for big pushes (first sync), and not on every single event.
      if (total > 5 && (done === total || Date.now() - shown > 400)) {
        shown = Date.now();
        set({ progress: [done, total] });
      }
    });
    set({ phase: "idle", lastSync: await getSetting("gcal_last_sync"), progress: undefined });
    if (r.pulled + r.imported > 0 || r.unmatched) {
      invalidateBusy();
      ownChange = true;
      changed();
    }
  } catch (e) {
    if (!(e instanceof GoogleError && e.offline)) reportError(e, "sync");
    const reconnect = (await getSetting("google_status")) === "reconnect" || (e instanceof GoogleError && e.status === 401);
    if (reconnect) await setSetting("google_status", "reconnect");
    set({
      phase: reconnect ? "reconnect" : e instanceof GoogleError && e.offline ? "offline" : "error",
      error: (e as Error).message,
      progress: undefined,
    });
  }
}

export function syncSoon(ms = 2500): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void syncNow();
  }, ms);
}

let started = false;

/** Called once when the app starts. */
export function startGoogle(): void {
  if (started || !isTauri()) return;
  started = true;
  // Local backups run even without Google; Drive copies are added once connected.
  setInterval(() => void autoBackup().catch((e) => reportError(e, "backup")), 60 * 60_000);
  if (!googleAvailable()) {
    void autoBackup().catch((e) => reportError(e, "backup"));
    return;
  }
  void getSetting("gcal_last_sync").then((lastSync) => set({ lastSync }));
  onChanged(() => {
    if (ownChange) ownChange = false;
    else syncSoon();
  });
  window.addEventListener("focus", () => {
    invalidateBusy();
    syncSoon(500);
  });
  setInterval(() => void syncNow(), 60_000);
  void syncNow().then(() => autoBackup()).catch(console.error);
}

/** Sign in, remember the account, pick the main calendar for busy checks, and sync. */
export async function connectGoogle(): Promise<void> {
  await signIn();
  if ((await grantedFeatures()).calendarList) {
    const cals = await listCalendars().catch(() => []);
    const primary = cals.find((c) => c.primary);
    if (primary) await setSetting("google_email", primary.id);
    if (primary && (await getSetting("gcal_busy_calendars")) === "[]")
      await setSetting("gcal_busy_calendars", JSON.stringify([primary.id]));
  }
  changed();
  startGoogle();
  await syncNow();
  void autoBackup().catch((e) => reportError(e, "backup"));
}

// Browser preview only: window.__tpSyncState({ phase: "idle" }) pretends Google is connected.
if (import.meta.env.DEV && typeof window !== "undefined" && !isTauri()) (window as { __tpSyncState?: typeof set }).__tpSyncState = set;

export const markOff = () => set({ phase: "off", error: undefined });
