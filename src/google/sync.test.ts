import { beforeEach, describe, expect, it } from "vitest";
import initSqlJs from "sql.js";
import { addDays } from "date-fns";
import { migrate, setDb, wrapSqlJs, type Db } from "../lib/db";
import { saveStudent } from "../data/students";
import { cancelLesson, createLesson, getLesson, moveLesson } from "../data/lessons";
import { getSetting, setSetting } from "../data/settings";
import { toDate } from "../lib/time";
import { GoogleError } from "./http";
import type { CalendarApi, EventBody, GEvent } from "./calendarApi";
import { getUnmatched, syncCalendar } from "./sync";

/** In-memory Google Calendar: enough behaviour for incremental sync (sync tokens, etags, deletions). */
class FakeCalendar implements CalendarApi {
  calendars = new Set<string>();
  events = new Map<string, GEvent & { seq: number; cal: string; reminders?: EventBody["reminders"] }>();
  seq = 0;
  calls = { insert: 0, patch: 0, delete: 0 };
  private n = 0;

  private touch(e: GEvent & { cal: string }) {
    const ev = { ...e, seq: ++this.seq, etag: `"${this.seq}"`, updated: new Date().toISOString() };
    this.events.set(e.id, ev);
    return ev;
  }
  private norm(b: EventBody): Partial<GEvent> {
    const strip = (t?: EventBody["start"]) => (t ? { dateTime: t.dateTime ?? undefined, timeZone: t.timeZone, date: t.date ?? undefined } : undefined);
    return { ...b, start: strip(b.start), end: strip(b.end) } as Partial<GEvent>;
  }
  async createCalendar() {
    const id = `cal${++this.n}`;
    this.calendars.add(id);
    return id;
  }
  async listEvents(cal: string, syncToken: string | null) {
    if (!this.calendars.has(cal)) throw new GoogleError(404, "Not Found");
    const since = Number(syncToken ?? 0);
    const items = [...this.events.values()].filter((e) => e.cal === cal && e.seq > since && (syncToken || e.status !== "cancelled"));
    return { items: items.map((e) => ({ ...e })), nextSyncToken: String(this.seq) };
  }
  async insertEvent(cal: string, b: EventBody) {
    this.calls.insert++;
    return this.touch({ ...(this.norm(b) as GEvent), id: `ev${++this.n}`, status: "confirmed", cal });
  }
  async patchEvent(cal: string, id: string, b: EventBody) {
    this.calls.patch++;
    const e = this.events.get(id);
    if (!e || e.status === "cancelled") throw new GoogleError(404, "Not Found");
    return this.touch({ ...e, ...(this.norm(b) as GEvent), cal });
  }
  async deleteEvent(_cal: string, id: string) {
    this.calls.delete++;
    const e = this.events.get(id);
    if (!e || e.status === "cancelled") throw new GoogleError(410, "Gone");
    this.touch({ ...e, status: "cancelled" });
  }
  // --- what the tutor does on the phone ---
  phoneMove(id: string, start: string, end: string) {
    const e = this.events.get(id)!;
    this.touch({ ...e, start: { dateTime: `${start}:00` }, end: { dateTime: `${end}:00` } });
  }
  phoneDelete(id: string) {
    this.touch({ ...this.events.get(id)!, status: "cancelled" });
  }
  phoneCreate(cal: string, summary: string, when: { start: string; end: string } | { date: string }) {
    const times = "date" in when
      ? { start: { date: when.date }, end: { date: when.date } }
      : { start: { dateTime: `${when.start}:00` }, end: { dateTime: `${when.end}:00` } };
    return this.touch({ id: `phone${++this.n}`, status: "confirmed", cal, summary, ...times } as GEvent & { cal: string });
  }
  phoneRename(id: string, summary: string) {
    this.touch({ ...this.events.get(id)!, summary });
  }
  ofLesson(id: number) {
    return [...this.events.values()].find((e) => e.extendedProperties?.private?.lessonId === String(id));
  }
}

let db: Db;
let g: FakeCalendar;
const day = (n: number) => toDate(addDays(new Date(), n));
const D = day(2);
let emma: number;

beforeEach(async () => {
  const SQL = await initSqlJs();
  db = wrapSqlJs(new SQL.Database());
  await migrate(db);
  setDb(db);
  g = new FakeCalendar();
  emma = await saveStudent({
    display_name: "Emma", full_name: "Emma Wilson", color: "#3b82f6", price_cents: 4000, duration_min: 90,
    pay_method: "card", due_after: 8, meet_link: "https://meet.google.com/abc-defg-hij", contact: "", about: "",
  });
});

const lesson = (start: string, min = 60) =>
  createLesson({ owner: { studentId: emma }, start, durationMin: min, priceCents: 4000 });
const sync = () => syncCalendar(g);

describe("Google Calendar sync", () => {
  it("creates the Lessons calendar and pushes lessons with reminder, Meet link and lesson id", async () => {
    const id = await lesson(`${D}T10:00`);
    const r = await sync();
    expect(r.pushed).toBe(1);
    expect(await getSetting("gcal_calendar_id")).toBe("cal1");
    const ev = g.ofLesson(id)!;
    expect(ev.summary).toBe("Emma");
    expect(ev.location).toBe("https://meet.google.com/abc-defg-hij");
    expect(ev.start?.dateTime).toBe(`${D}T10:00:00`);
    expect(ev.end?.dateTime).toBe(`${D}T11:00:00`);
    expect(ev.reminders).toEqual({ useDefault: false, overrides: [{ method: "popup", minutes: 10 }] });
    expect((await getLesson(id))!.dirty).toBe(0);

    // Nothing changed: a second run does nothing (our own write is recognised by its etag).
    const again = await sync();
    expect(again).toEqual({ pulled: 0, imported: 0, pushed: 0, deleted: 0, unmatched: false });
  });

  it("applies a move/resize made on the phone", async () => {
    const id = await lesson(`${D}T10:00`);
    await sync();
    g.phoneMove(g.ofLesson(id)!.id, `${D}T14:00`, `${D}T15:30`);
    const r = await sync();
    expect(r.pulled).toBe(1);
    const l = (await getLesson(id))!;
    expect([l.start, l.duration_min, l.moved_from, l.move_reason]).toEqual([`${D}T14:00`, 90, `${D}T10:00`, "Moved on the phone"]);
    expect(g.calls.patch).toBe(0); // no echo back to Google
  });

  it("cancels a lesson deleted on the phone and lists it for rescheduling", async () => {
    const id = await lesson(`${D}T10:00`);
    await sync();
    g.phoneDelete(g.ofLesson(id)!.id);
    await sync();
    const l = (await getLesson(id))!;
    expect([l.status, l.to_reschedule, l.cancel_reason, l.gcal_id]).toEqual(["cancelled", 1, "Deleted in Google Calendar", null]);
  });

  it("turns an event created on the phone into a lesson", async () => {
    await sync();
    const ev = g.phoneCreate("cal1", "emma 4pm", { start: `${D}T16:00`, end: `${D}T17:00` });
    const r = await sync();
    expect(r.imported).toBe(1);
    const [l] = await db.select<{ id: number; start: string; duration_min: number; student_id: number }>("SELECT * FROM lessons");
    expect([l.start, l.duration_min, l.student_id]).toEqual([`${D}T16:00`, 60, emma]);
    const after = g.events.get(ev.id)!;
    expect(after.summary).toBe("Emma");
    expect(after.extendedProperties?.private?.lessonId).toBe(String(l.id));
    expect((await sync()).pushed).toBe(0);
  });

  it("uses the time in the title for an all-day phone event", async () => {
    await sync();
    const ev = g.phoneCreate("cal1", "Emma 10am", { date: D });
    await sync();
    const [l] = await db.select<{ start: string; duration_min: number }>("SELECT * FROM lessons");
    expect([l.start, l.duration_min]).toEqual([`${D}T10:00`, 90]);
    expect(g.events.get(ev.id)!.start).toMatchObject({ dateTime: `${D}T10:00:00` });
  });

  it("keeps unrecognised phone events in a list until they are renamed", async () => {
    await sync();
    const ev = g.phoneCreate("cal1", "Dentist", { start: `${D}T12:00`, end: `${D}T13:00` });
    await sync();
    expect((await getUnmatched()).map((u) => [u.title, u.when, u.end])).toEqual([["Dentist", `${D}T12:00`, `${D}T13:00`]]);
    expect((await sync()).unmatched).toBe(false); // nothing new
    g.phoneRename(ev.id, "Emma");
    await sync();
    expect(await getUnmatched()).toEqual([]);
    expect((await db.select("SELECT * FROM lessons")).length).toBe(1);
  });

  it("deletes the event when a lesson is cancelled here", async () => {
    const id = await lesson(`${D}T10:00`);
    await sync();
    const evId = g.ofLesson(id)!.id;
    await cancelLesson(id, "Illness", true);
    const r = await sync();
    expect(r.deleted).toBe(1);
    expect(g.events.get(evId)!.status).toBe("cancelled");
    expect((await getLesson(id))!.status).toBe("cancelled"); // not confused by our own deletion
  });

  it("latest change wins: an edit here after the phone edit is kept", async () => {
    const id = await lesson(`${D}T10:00`);
    await sync();
    g.phoneMove(g.ofLesson(id)!.id, `${D}T14:00`, `${D}T15:00`);
    await new Promise((r) => setTimeout(r, 5));
    await moveLesson(id, `${D}T18:00`, 60);
    await sync();
    expect((await getLesson(id))!.start).toBe(`${D}T18:00`);
    expect(g.ofLesson(id)!.start?.dateTime).toBe(`${D}T18:00:00`);
  });

  it("re-creates the Lessons calendar if it was deleted in Google", async () => {
    const id = await lesson(`${D}T10:00`);
    await sync();
    g.calendars.clear();
    g.events.clear();
    const r = await sync();
    const calId = await getSetting("gcal_calendar_id");
    expect(calId).not.toBe("cal1");
    expect(g.calendars.has(calId)).toBe(true);
    expect(r.pushed).toBe(1);
    expect(g.ofLesson(id)!.cal).toBe(calId);
  });

  it("removes app events whose lesson no longer exists (e.g. after restoring a backup)", async () => {
    const id = await lesson(`${D}T10:00`);
    await sync();
    const evId = g.ofLesson(id)!.id;
    await db.execute("DELETE FROM lessons");
    await setSetting("gcal_sync_token", ""); // restore clears the token → full re-read
    await sync();
    expect(g.events.get(evId)!.status).toBe("cancelled");
  });

  it("does not push lessons that are long past", async () => {
    await lesson(`${day(-30)}T10:00`);
    expect((await sync()).pushed).toBe(0);
  });
});

