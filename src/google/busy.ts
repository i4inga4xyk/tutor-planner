// Busy times from the tutor's other Google calendars (free/busy only — no titles or details),
// used to warn when a lesson overlaps a personal event and for the optional gray "Busy" blocks.
import { addDays } from "date-fns";
import { getSetting } from "../data/settings";
import { datePart, endOf, parseLocal, toDate, toLocal } from "../lib/time";
import { gfetch } from "./api";
import { getUnmatched } from "./sync";
import { isTauri } from "../lib/db";
import { reportError } from "../lib/errors";
import { googleAvailable } from "./http";

const BASE = "https://www.googleapis.com/calendar/v3";
const CACHE_MS = 2 * 60 * 1000;

export interface CalendarInfo {
  id: string;
  name: string;
  primary: boolean;
  color: string;
}

/** Local wall-clock interval. */
export interface Busy {
  start: string;
  end: string;
  /** set for events in the "Lessons" calendar that aren't lessons (e.g. "Dentist") */
  title?: string;
}

export async function listCalendars(): Promise<CalendarInfo[]> {
  const own = await getSetting("gcal_calendar_id");
  const r = await gfetch<{ items?: { id: string; summary?: string; summaryOverride?: string; primary?: boolean; backgroundColor?: string }[] }>(
    `${BASE}/users/me/calendarList`,
    { query: { minAccessRole: "freeBusyReader", maxResults: 250 } },
  );
  return (r.items ?? [])
    .filter((c) => c.id !== own)
    .map((c) => ({ id: c.id, name: c.summaryOverride || c.summary || c.id, primary: !!c.primary, color: c.backgroundColor ?? "#9ca3af" }))
    .sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name));
}

export async function busyCalendarIds(): Promise<string[]> {
  try {
    return JSON.parse(await getSetting("gcal_busy_calendars")) as string[];
  } catch {
    return [];
  }
}

const cache = new Map<string, { at: number; data: Promise<Busy[]> }>();
export const invalidateBusy = () => cache.clear();

/** Busy intervals between two local times, merged across the selected calendars. */
export async function busyBetween(from: string, to: string): Promise<Busy[]> {
  // Browser preview only (pnpm dev): window.__tpFakeBusy = [{ start, end }] to try the busy UI without Google.
  const fake = import.meta.env.DEV && typeof window !== "undefined" && !isTauri() ? (window as { __tpFakeBusy?: Busy[] }).__tpFakeBusy : undefined;
  if (fake) return fake.filter((b) => b.start < to && b.end > from);
  if (!googleAvailable() || (await getSetting("google_status")) !== "ok") return [];
  // Events in "Lessons" that didn't match a student: personal events saved there by mistake.
  const own: Busy[] = (await getUnmatched())
    .filter((u) => u.end && u.when < to && u.end > from)
    .map((u) => ({ start: u.when, end: u.end!, title: u.title }));
  return [...(await otherCalendarsBusy(from, to)), ...own];
}

async function otherCalendarsBusy(from: string, to: string): Promise<Busy[]> {
  const ids = await busyCalendarIds();
  if (!ids.length) return [];
  const key = `${from}|${to}|${ids.join(",")}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  const data = fetchBusy(from, to, ids);
  cache.set(key, { at: Date.now(), data });
  data.catch((e) => {
    cache.delete(key);
    reportError(e, "busy");
  });
  return data;
}

async function fetchBusy(from: string, to: string, ids: string[]): Promise<Busy[]> {
  const r = await gfetch<{ calendars: Record<string, { busy?: { start: string; end: string }[] }> }>(`${BASE}/freeBusy`, {
    method: "POST",
    json: { timeMin: parseLocal(from).toISOString(), timeMax: parseLocal(to).toISOString(), items: ids.map((id) => ({ id })) },
  });
  const all = Object.values(r.calendars ?? {})
    .flatMap((c) => c.busy ?? [])
    .map((b) => ({ start: toLocal(new Date(b.start)), end: toLocal(new Date(b.end)) }))
    .sort((a, b) => a.start.localeCompare(b.start));
  const merged: Busy[] = [];
  for (const b of all) {
    const last = merged[merged.length - 1];
    if (last && b.start <= last.end) last.end = b.end > last.end ? b.end : last.end;
    else merged.push({ ...b });
  }
  return merged;
}

/** Busy intervals overlapping a lesson slot (empty when Google isn't set up or unreachable). */
export async function busyOverlaps(start: string, durationMin: number): Promise<Busy[]> {
  const day = datePart(start);
  const next = toDate(addDays(parseLocal(day), 1));
  try {
    const busy = await busyBetween(`${day}T00:00`, `${next}T00:00`);
    const end = endOf(start, durationMin);
    return busy.filter((b) => b.start < end && b.end > start);
  } catch {
    return [];
  }
}
