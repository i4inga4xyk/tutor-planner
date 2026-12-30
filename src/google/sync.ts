// Two-way sync between lessons and the app's own "Lessons" Google calendar.
//
// Order of one run: pull (apply phone changes) → delete events of cancelled/deleted lessons →
// push lessons changed here (dirty = 1).
// - Lessons are linked to events by lessons.gcal_id; gcal_etag remembers the version we last saw,
//   so our own writes coming back from Google are recognised and skipped.
// - Conflicts: the most recent change wins (event.updated vs lessons.updated_at).
// - An event deleted on the phone cancels the lesson and puts it on the "To reschedule" list.
// - An event created on the phone titled "<Display name> 10am" becomes a lesson.
import { addDays } from "date-fns";
import { getDb, type Db } from "../lib/db";
import { getSetting, setSetting } from "../data/settings";
import { createLesson } from "../data/lessons";
import { listGroups, listStudents } from "../data/students";
import type { Lesson, Owner } from "../data/types";
import { parsePhoneTitle, type NameCandidate } from "../domain/phoneTitle";
import { endOf, toLocal } from "../lib/time";
import { GoogleError } from "./http";
import type { CalendarApi, EventBody, GEvent } from "./calendarApi";

export const CALENDAR_NAME = "Lessons";
/** Lessons that ended more than this many days ago are not sent to Google any more. */
const PUSH_PAST_DAYS = 14;
const CONCURRENCY = 3;

export interface Unmatched {
  id: string;
  title: string;
  when: string;
  /** end of a timed event — such events count as busy time */
  end?: string;
  why: string;
}

export interface SyncResult {
  /** lessons changed by phone edits (moved, resized, cancelled) */
  pulled: number;
  imported: number;
  pushed: number;
  deleted: number;
  /** the list of unrecognised events changed */
  unmatched: boolean;
}

type Row = Lesson & { who: string; meet_link: string };

const ROW_SQL = `
  SELECT l.*, COALESCE(s.display_name, g.name, '?') AS who, COALESCE(s.meet_link, g.meet_link, '') AS meet_link
  FROM lessons l LEFT JOIN students s ON s.id = l.student_id LEFT JOIN groups g ON g.id = l.group_id`;

export const timeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

const gone = (e: unknown) => e instanceof GoogleError && (e.status === 404 || e.status === 410);

export function eventBody(l: Row, reminderMin: number, tz: string): EventBody {
  const at = (s: string) => ({ dateTime: `${s}:00`, timeZone: tz });
  return {
    summary: l.who,
    location: l.meet_link,
    start: at(l.start),
    end: at(endOf(l.start, l.duration_min)),
    reminders: { useDefault: false, overrides: reminderMin > 0 ? [{ method: "popup", minutes: reminderMin }] : [] },
    extendedProperties: { private: { lessonId: String(l.id) } },
  };
}

/** Local wall-clock start and length of a timed event; null for all-day events. */
export function eventTimes(e: GEvent): { start: string; duration: number } | null {
  if (!e.start?.dateTime || !e.end?.dateTime) return null;
  const s = new Date(e.start.dateTime);
  const end = new Date(e.end.dateTime);
  return { start: toLocal(s), duration: Math.max(5, Math.round((end.getTime() - s.getTime()) / 60000)) };
}

async function pool<T>(items: T[], fn: (t: T) => Promise<void>): Promise<void> {
  let i = 0;
  const worker = async () => {
    while (i < items.length) await fn(items[i++]);
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
}

export async function getUnmatched(): Promise<Unmatched[]> {
  try {
    return JSON.parse(await getSetting("gcal_unmatched")) as Unmatched[];
  } catch {
    return [];
  }
}

export async function syncCalendar(
  api: CalendarApi,
  onProgress?: (done: number, total: number) => void,
): Promise<SyncResult> {
  const db = await getDb();
  const r: SyncResult = { pulled: 0, imported: 0, pushed: 0, deleted: 0, unmatched: false };
  let calId = await getSetting("gcal_calendar_id");
  if (!calId) calId = await createCalendar(api, db);
  try {
    await pull(api, db, calId, r);
  } catch (e) {
    if (!gone(e)) throw e;
    calId = await createCalendar(api, db); // the "Lessons" calendar was deleted in Google
    await pull(api, db, calId, r);
  }
  await pushDeletions(api, db, calId, r);
  await push(api, db, calId, r, onProgress);
  await setSetting("gcal_last_sync", new Date().toISOString());
  return r;
}

/** Creates the "Lessons" calendar; every lesson will be sent to it again. */
async function createCalendar(api: CalendarApi, db: Db): Promise<string> {
  const id = await api.createCalendar(CALENDAR_NAME, timeZone());
  await setSetting("gcal_calendar_id", id);
  await setSetting("gcal_sync_token", "");
  await setSetting("gcal_unmatched", "[]");
  await db.execute("UPDATE lessons SET gcal_id=NULL, gcal_etag=NULL, dirty=1 WHERE status <> 'cancelled'");
  await db.execute("DELETE FROM gcal_deletions");
  return id;
}

async function pull(api: CalendarApi, db: Db, calId: string, r: SyncResult): Promise<void> {
  const token = (await getSetting("gcal_sync_token")) || null;
  const events: GEvent[] = [];
  let nextSync: string | undefined;
  try {
    let page: string | undefined;
    do {
      const p = await api.listEvents(calId, token, page);
      events.push(...p.items);
      page = p.nextPageToken;
      nextSync = p.nextSyncToken ?? nextSync;
    } while (page);
  } catch (e) {
    // 410 with a sync token: Google wants a full re-read.
    if (token && e instanceof GoogleError && e.status === 410) {
      await setSetting("gcal_sync_token", "");
      return pull(api, db, calId, r);
    }
    throw e;
  }

  const unmatched = new Map((await getUnmatched()).map((u) => [u.id, u]));
  const candidates = await nameCandidates();
  for (const e of events) {
    unmatched.delete(e.id);
    const u = await applyEvent(api, db, calId, e, candidates, r);
    if (u) unmatched.set(u.id, u);
  }
  const json = JSON.stringify([...unmatched.values()]);
  if (json !== (await getSetting("gcal_unmatched"))) {
    await setSetting("gcal_unmatched", json);
    r.unmatched = true;
  }
  if (nextSync) await setSetting("gcal_sync_token", nextSync);
}

async function nameCandidates(): Promise<(NameCandidate & { owner: Owner; price: number; duration: number })[]> {
  const students = await listStudents();
  const groups = await listGroups();
  return [
    ...students.map((s) => ({ kind: "student" as const, id: s.id, name: s.display_name, owner: { studentId: s.id }, price: s.price_cents, duration: s.duration_min })),
    ...groups.map((g) => ({ kind: "group" as const, id: g.id, name: g.name, owner: { groupId: g.id }, price: g.price_cents, duration: g.duration_min })),
  ];
}

/** Applies one changed event. Returns an entry for the "not recognised" list, if any. */
async function applyEvent(
  api: CalendarApi, db: Db, calId: string, e: GEvent,
  candidates: Awaited<ReturnType<typeof nameCandidates>>, r: SyncResult,
): Promise<Unmatched | null> {
  const [l] = await db.select<Lesson>("SELECT * FROM lessons WHERE gcal_id = ?", [e.id]);
  if (l) {
    if (l.gcal_etag === e.etag) return null; // our own write coming back
    const remoteNewer = Date.parse(e.updated) >= Date.parse(l.updated_at);
    if (!remoteNewer && l.dirty) {
      // Changed here after the phone edit: ours wins. If the phone deleted it, create it again.
      if (e.status === "cancelled") await db.execute("UPDATE lessons SET gcal_id=NULL, gcal_etag=NULL WHERE id=?", [l.id]);
      return null;
    }
    if (e.status === "cancelled") {
      if (l.status === "scheduled")
        await db.execute(
          `UPDATE lessons SET status='cancelled', cancel_reason='Deleted in Google Calendar', to_reschedule=1,
           gcal_id=NULL, gcal_etag=NULL, dirty=0, updated_at=? WHERE id=?`,
          [e.updated, l.id],
        );
      // A past lesson removed from the phone calendar keeps its record (given/paid history).
      else await db.execute("UPDATE lessons SET gcal_id=NULL, gcal_etag=NULL, dirty=0 WHERE id=?", [l.id]);
      r.pulled++;
      return null;
    }
    const t = eventTimes(e);
    if (!t) {
      // Turned into an all-day event on the phone: put the lesson's time back.
      await db.execute("UPDATE lessons SET gcal_etag=?, dirty=1 WHERE id=?", [e.etag, l.id]);
      return null;
    }
    if (t.start !== l.start || t.duration !== l.duration_min) {
      const original = l.moved_from ?? (l.start !== t.start ? l.start : null);
      await db.execute(
        `UPDATE lessons SET start=?, duration_min=?, moved_from=?, move_reason=?, gcal_etag=?, updated_at=? WHERE id=?`,
        [t.start, t.duration, original === t.start ? null : original,
          l.move_reason || (t.start !== l.start ? "Moved on the phone" : ""), e.etag, e.updated, l.id],
      );
      r.pulled++;
    } else {
      await db.execute("UPDATE lessons SET gcal_etag=? WHERE id=?", [e.etag, l.id]);
    }
    return null;
  }

  if (e.status === "cancelled") return null;
  const [pendingDelete] = await db.select("SELECT 1 FROM gcal_deletions WHERE gcal_id=?", [e.id]);
  if (pendingDelete) return null;
  if (e.extendedProperties?.private?.lessonId) {
    // Made by this app for a lesson that no longer exists here (e.g. after restoring a backup).
    await api.deleteEvent(calId, e.id).catch((err) => { if (!gone(err)) throw err; });
    r.deleted++;
    return null;
  }

  // Created on the phone.
  const title = (e.summary ?? "").trim();
  const when = e.start?.dateTime ? toLocal(new Date(e.start.dateTime)) : (e.start?.date ?? "");
  const end = e.end?.dateTime ? toLocal(new Date(e.end.dateTime)) : undefined;
  if (e.recurrence || e.recurringEventId)
    return { id: e.id, title, when, end, why: "Repeating events can't be imported — add a regular schedule in the app instead." };
  const { match, time } = parsePhoneTitle(title, candidates);
  const c = match && candidates.find((x) => x.kind === match.kind && x.id === match.id);
  // Not a student's name: probably a personal event saved to "Lessons" — shown as busy time.
  if (!c) return { id: e.id, title, when, end, why: "No student or group with this name." };
  const t = eventTimes(e);
  const allDay = !t;
  const start = t?.start ?? (e.start?.date && time ? `${e.start.date}T${time}` : null);
  if (!start) return { id: e.id, title, when, end, why: "No time — add one, like “Emma 10am”." };

  const id = await createLesson(
    { owner: c.owner, start, durationMin: t?.duration ?? c.duration, priceCents: c.price, gcal: { id: e.id, etag: e.etag } },
    db,
  );
  // Make it a proper lesson event right away: name, Meet link, reminder, link to the lesson.
  const [row] = await db.select<Row>(`${ROW_SQL} WHERE l.id = ?`, [id]);
  const body = eventBody(row, Number(await getSetting("reminder_minutes")), timeZone());
  if (allDay) {
    body.start = { ...(body.start as { dateTime: string; timeZone: string }), date: null };
    body.end = { ...(body.end as { dateTime: string; timeZone: string }), date: null };
  }
  const ev = await api.patchEvent(calId, e.id, body);
  await db.execute("UPDATE lessons SET gcal_etag=?, dirty=0 WHERE id=?", [ev.etag, id]);
  r.imported++;
  return null;
}

async function pushDeletions(api: CalendarApi, db: Db, calId: string, r: SyncResult): Promise<void> {
  const rows = await db.select<{ gcal_id: string }>("SELECT gcal_id FROM gcal_deletions");
  await pool(rows, async ({ gcal_id }) => {
    await api.deleteEvent(calId, gcal_id).catch((e) => { if (!gone(e)) throw e; });
    await db.execute("DELETE FROM gcal_deletions WHERE gcal_id=?", [gcal_id]);
    r.deleted++;
  });
}

async function push(
  api: CalendarApi, db: Db, calId: string, r: SyncResult,
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  const from = toLocal(addDays(new Date(), -PUSH_PAST_DAYS));
  const rows = await db.select<Row>(
    `${ROW_SQL} WHERE l.dirty = 1 AND l.status <> 'cancelled' AND l.start >= ? ORDER BY l.start`,
    [from],
  );
  if (!rows.length) return;
  const reminder = Number(await getSetting("reminder_minutes"));
  const tz = timeZone();
  let done = 0;
  onProgress?.(0, rows.length);
  await pool(rows, async (l) => {
    const body = eventBody(l, reminder, tz);
    let ev: GEvent | null = null;
    if (l.gcal_id) ev = await api.patchEvent(calId, l.gcal_id, body).catch((e) => { if (gone(e)) return null; throw e; });
    ev ??= await api.insertEvent(calId, body);
    // Only clear "dirty" if the lesson didn't change again while we were talking to Google.
    await db.execute(
      "UPDATE lessons SET gcal_id=?, gcal_etag=?, dirty = CASE WHEN updated_at = ? THEN 0 ELSE dirty END WHERE id=?",
      [ev.id, ev.etag, l.updated_at, l.id],
    );
    r.pushed++;
    onProgress?.(++done, rows.length);
  });
}
