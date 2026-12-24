import { gfetch } from "./api";

const BASE = "https://www.googleapis.com/calendar/v3";

export interface GTime {
  dateTime?: string;
  date?: string;
  timeZone?: string;
}

export interface GEvent {
  id: string;
  etag: string;
  status: "confirmed" | "tentative" | "cancelled";
  updated: string;
  summary?: string;
  location?: string;
  description?: string;
  start?: GTime;
  end?: GTime;
  recurrence?: string[];
  recurringEventId?: string;
  extendedProperties?: { private?: Record<string, string> };
}

export type EventBody = Partial<Omit<GEvent, "start" | "end">> & {
  start?: GTime | { dateTime: string; timeZone: string; date: null };
  end?: GTime | { dateTime: string; timeZone: string; date: null };
  reminders?: { useDefault: boolean; overrides: { method: "popup"; minutes: number }[] };
};

export interface EventPage {
  items: GEvent[];
  nextPageToken?: string;
  nextSyncToken?: string;
}

/** The slice of the Calendar API the sync engine uses (tests swap in a fake). */
export interface CalendarApi {
  createCalendar(summary: string, timeZone: string): Promise<string>;
  listEvents(calendarId: string, syncToken: string | null, pageToken?: string): Promise<EventPage>;
  insertEvent(calendarId: string, body: EventBody): Promise<GEvent>;
  patchEvent(calendarId: string, eventId: string, body: EventBody): Promise<GEvent>;
  deleteEvent(calendarId: string, eventId: string): Promise<void>;
}

const enc = encodeURIComponent;

export const googleCalendarApi: CalendarApi = {
  async createCalendar(summary, timeZone) {
    const c = await gfetch<{ id: string }>(`${BASE}/calendars`, { method: "POST", json: { summary, timeZone } });
    return c.id;
  },
  listEvents(calendarId, syncToken, pageToken) {
    return gfetch<EventPage>(`${BASE}/calendars/${enc(calendarId)}/events`, {
      query: { syncToken: syncToken ?? undefined, pageToken, maxResults: 250, showDeleted: true },
    });
  },
  insertEvent(calendarId, body) {
    return gfetch<GEvent>(`${BASE}/calendars/${enc(calendarId)}/events`, { method: "POST", json: body });
  },
  patchEvent(calendarId, eventId, body) {
    return gfetch<GEvent>(`${BASE}/calendars/${enc(calendarId)}/events/${enc(eventId)}`, { method: "PATCH", json: body });
  },
  async deleteEvent(calendarId, eventId) {
    await gfetch(`${BASE}/calendars/${enc(calendarId)}/events/${enc(eventId)}`, { method: "DELETE" });
  },
};
