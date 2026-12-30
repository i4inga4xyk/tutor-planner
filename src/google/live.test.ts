// LIVE end-to-end sync test against a real Google account. Skipped unless LIVE_GOOGLE=1.
//
//   node scripts/gcal-tester.mjs login        (once)
//   LIVE_GOOGLE=1 pnpm vitest run src/google/live.test.ts
//
// Runs the app's real code — lesson functions used by the screens, the sync engine, busy times —
// against Google. The "phone" side calls the Calendar API directly. Everything happens in a
// temporary calendar ("Tutor Planner sync test"), plus one temporary event in the main calendar
// for busy times; both are removed at the end.
/// <reference types="node" />
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { addDays } from "date-fns";
import { migrate, setDb, wrapSqlJs, type Db } from "../lib/db";
import { saveStudent } from "../data/students";
import { cancelLesson, createLesson, deleteLesson, getLesson, markGiven, moveLesson } from "../data/lessons";
import { createSeries } from "../data/series";
import { setSetting } from "../data/settings";
import { isoWeekday, toDate } from "../lib/time";
import type { GEvent } from "./calendarApi";

const ROOT = process.cwd();
const TOKEN_FILE = join(ROOT, ".dev/gcal-tester.json");
const LIVE = process.env.LIVE_GOOGLE === "1" && existsSync(TOKEN_FILE);
const env = LIVE
  ? Object.fromEntries(readFileSync(join(ROOT, ".env.local"), "utf8").split("\n").filter((l: string) => l.includes("=")).map((l: string) => l.split(/=(.*)/s).slice(0, 2)))
  : {};

let token = "";
async function getToken(): Promise<string> {
  if (token) return token;
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.VITE_GOOGLE_CLIENT_ID, client_secret: env.VITE_GOOGLE_CLIENT_SECRET,
      grant_type: "refresh_token", refresh_token: JSON.parse(readFileSync(TOKEN_FILE, "utf8")).refresh_token,
    }),
  });
  token = (await r.json()).access_token;
  return token;
}

// The app's Google layer, minus the desktop-only parts: token from the tester login, "available".
vi.mock("./auth", async (orig) => ({ ...(await orig<typeof import("./auth")>()), accessToken: () => getToken(), dropAccessToken: () => {} }));
vi.mock("./http", async (orig) => ({ ...(await orig<typeof import("./http")>()), googleAvailable: () => true }));

const { syncCalendar, getUnmatched, eventTimes } = await import("./sync");
const { googleCalendarApi } = await import("./calendarApi");
const { busyBetween, busyOverlaps, invalidateBusy } = await import("./busy");

const API = "https://www.googleapis.com/calendar/v3";
async function g<T = GEvent>(path: string, method = "GET", json?: unknown): Promise<T> {
  const r = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${await getToken()}`, ...(json ? { "Content-Type": "application/json" } : {}) },
    body: json ? JSON.stringify(json) : undefined,
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text}`);
  return (text ? JSON.parse(text) : null) as T;
}

const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const at = (s: string) => ({ dateTime: `${s}:00`, timeZone: tz });
let cal = "";
let personalEventId = "";
const enc = encodeURIComponent;
/** What the tutor does on the phone. */
const phone = {
  create: (summary: string, start: string, end: string) => g(`/calendars/${enc(cal)}/events`, "POST", { summary, start: at(start), end: at(end) }),
  createAllDay: (summary: string, date: string) => {
    const next = toDate(addDays(new Date(`${date}T12:00`), 1));
    return g(`/calendars/${enc(cal)}/events`, "POST", { summary, start: { date }, end: { date: next } });
  },
  move: (id: string, start: string, end: string) => g(`/calendars/${enc(cal)}/events/${id}`, "PATCH", { start: at(start), end: at(end) }),
  rename: (id: string, summary: string) => g(`/calendars/${enc(cal)}/events/${id}`, "PATCH", { summary }),
  remove: (id: string) => g(`/calendars/${enc(cal)}/events/${id}`, "DELETE"),
  get: (id: string) => g(`/calendars/${enc(cal)}/events/${id}`),
};

let db: Db;
const day = (n: number) => toDate(addDays(new Date(), n));
const D1 = day(3), D2 = day(4), D3 = day(5);
let emma = 0, liam = 0;

const lessonRow = async (id: number) => (await getLesson(id))!;
/** Sync until the condition holds (Google's change feed can lag by a second or two). */
async function syncUntil(check: () => Promise<boolean>, what: string): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await syncCalendar(googleCalendarApi);
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`Sync never reached: ${what}`);
}
const syncOnce = () => syncCalendar(googleCalendarApi);

describe.skipIf(!LIVE)("LIVE Google Calendar sync", () => {
  beforeAll(async () => {
    const SQL = await initSqlJs();
    db = wrapSqlJs(new SQL.Database());
    await migrate(db);
    setDb(db);
    cal = (await g<{ id: string }>("/calendars", "POST", { summary: "Tutor Planner sync test", timeZone: tz })).id;
    await setSetting("gcal_calendar_id", cal);
    await setSetting("google_status", "ok");
    await setSetting("gcal_busy_calendars", JSON.stringify(["primary"]));
    const base = { full_name: "", price_cents: 4000, duration_min: 60, pay_method: "card" as const, due_after: 8, contact: "", about: "" };
    emma = await saveStudent({ ...base, display_name: "Emma", color: "#3b82f6", meet_link: "https://meet.google.com/aaa-bbbb-ccc" });
    liam = await saveStudent({ ...base, display_name: "Liam Chen", color: "#f97316", meet_link: "", duration_min: 90 });
    await syncOnce(); // first full read of the (empty) calendar
  }, 60_000);

  afterAll(async () => {
    if (cal) await g(`/calendars/${enc(cal)}`, "DELETE").catch(() => {});
    if (personalEventId) await g(`/calendars/primary/events/${personalEventId}`, "DELETE").catch(() => {});
  }, 60_000);

  // ---------- lessons changed in the app ----------

  it("app: a new lesson appears in Google with name, Meet link, reminder and lesson link", async () => {
    const id = await createLesson({ owner: { studentId: emma }, start: `${D1}T10:00`, durationMin: 60, priceCents: 4000 });
    await syncOnce();
    const l = await lessonRow(id);
    expect(l.gcal_id).toBeTruthy();
    expect(l.dirty).toBe(0);
    const ev = await phone.get(l.gcal_id!);
    expect(ev.summary).toBe("Emma");
    expect(ev.location).toBe("https://meet.google.com/aaa-bbbb-ccc");
    expect(eventTimes(ev)).toEqual({ start: `${D1}T10:00`, duration: 60 });
    expect((ev as GEvent & { reminders: unknown }).reminders).toEqual({ useDefault: false, overrides: [{ method: "popup", minutes: 10 }] });
    expect(ev.extendedProperties?.private?.lessonId).toBe(String(id));
  }, 60_000);

  it("app: moving, resizing, renaming the student, marking given → event follows", async () => {
    const id = await createLesson({ owner: { studentId: liam }, start: `${D1}T12:00`, durationMin: 90, priceCents: 4000 });
    await syncOnce();
    await moveLesson(id, `${D2}T15:30`, 45);
    await syncOnce();
    const evId = (await lessonRow(id)).gcal_id!;
    expect(eventTimes(await phone.get(evId))).toEqual({ start: `${D2}T15:30`, duration: 45 });

    await saveStudent({ id: liam, display_name: "Liam", full_name: "", color: "#f97316", price_cents: 4000, duration_min: 90,
      pay_method: "card", due_after: 8, meet_link: "https://meet.google.com/zzz-yyyy-xxx", contact: "", about: "" });
    await syncOnce();
    const ev = await phone.get(evId);
    expect([ev.summary, ev.location]).toEqual(["Liam", "https://meet.google.com/zzz-yyyy-xxx"]);

    await markGiven(id, "Unit 3", "Ex. 1–4");
    await syncOnce();
    expect((await phone.get(evId)).status).toBe("confirmed"); // given lessons stay in the calendar
    expect((await lessonRow(id)).status).toBe("given");
  }, 90_000);

  it("app: cancelling removes the event, rescheduling brings it back; deleting removes it", async () => {
    const id = await createLesson({ owner: { studentId: emma }, start: `${D2}T09:00`, durationMin: 60, priceCents: 4000 });
    await syncOnce();
    const first = (await lessonRow(id)).gcal_id!;
    await cancelLesson(id, "Illness", true);
    await syncOnce();
    expect((await phone.get(first)).status).toBe("cancelled");
    expect((await lessonRow(id)).status).toBe("cancelled"); // our own deletion isn't mistaken for a phone delete

    await moveLesson(id, `${D3}T09:00`, 60); // reschedule from the "To reschedule" list
    await syncOnce();
    const again = await lessonRow(id);
    expect(again.status).toBe("scheduled");
    expect(eventTimes(await phone.get(again.gcal_id!))).toEqual({ start: `${D3}T09:00`, duration: 60 });

    await deleteLesson(id);
    await syncOnce();
    expect((await phone.get(again.gcal_id!)).status).toBe("cancelled");
  }, 90_000);

  it("app: a weekly schedule creates its events", async () => {
    const weekday = isoWeekday(new Date(`${D3}T12:00`));
    const { created } = await createSeries({
      owner: { studentId: emma }, weekday, startTime: "18:00", durationMin: 60, priceCents: 4000,
      everyWeeks: 1, fromDate: D3, endDate: toDate(addDays(new Date(`${D3}T12:00`), 21)),
    });
    expect(created).toBe(4);
    const r = await syncOnce();
    expect(r.pushed).toBe(4);
    const ids = await db.select<{ gcal_id: string }>("SELECT gcal_id FROM lessons WHERE series_id IS NOT NULL");
    expect(ids.every((x) => x.gcal_id)).toBe(true);
  }, 120_000);

  // ---------- lessons changed on the phone ----------

  it("phone: “Emma 4pm” becomes a lesson and the event is tidied up", async () => {
    const ev = await phone.create("emma 4pm", `${D1}T16:00`, `${D1}T17:00`);
    let lessonId = 0;
    await syncUntil(async () => {
      const [l] = await db.select<{ id: number }>("SELECT id FROM lessons WHERE gcal_id=?", [ev.id]);
      lessonId = l?.id ?? 0;
      return !!l;
    }, "phone event imported");
    const l = await lessonRow(lessonId);
    expect([l.student_id, l.start, l.duration_min, l.status]).toEqual([emma, `${D1}T16:00`, 60, "scheduled"]);
    const after = await phone.get(ev.id);
    expect(after.summary).toBe("Emma");
    expect(after.extendedProperties?.private?.lessonId).toBe(String(lessonId));
  }, 60_000);

  it("phone: all-day “Liam 10am” becomes a 10am lesson of Liam's usual length", async () => {
    const ev = await phone.createAllDay("Liam 10am", D3);
    await syncUntil(async () => (await db.select("SELECT 1 FROM lessons WHERE gcal_id=?", [ev.id])).length > 0, "all-day import");
    const [l] = await db.select<{ start: string; duration_min: number; student_id: number }>("SELECT * FROM lessons WHERE gcal_id=?", [ev.id]);
    expect([l.student_id, l.start, l.duration_min]).toEqual([liam, `${D3}T10:00`, 90]);
    expect(eventTimes(await phone.get(ev.id))).toEqual({ start: `${D3}T10:00`, duration: 90 });
  }, 60_000);

  it("phone: moving and resizing a lesson moves it in the app", async () => {
    const id = await createLesson({ owner: { studentId: emma }, start: `${D1}T13:00`, durationMin: 60, priceCents: 4000 });
    await syncOnce();
    const evId = (await lessonRow(id)).gcal_id!;
    await phone.move(evId, `${D2}T11:00`, `${D2}T12:30`);
    await syncUntil(async () => (await lessonRow(id)).start === `${D2}T11:00`, "phone move applied");
    const l = await lessonRow(id);
    expect([l.duration_min, l.moved_from, l.move_reason]).toEqual([90, `${D1}T13:00`, "Moved on the phone"]);
  }, 60_000);

  it("phone: renaming a lesson's event doesn't change the lesson", async () => {
    const id = await createLesson({ owner: { studentId: emma }, start: `${D2}T17:00`, durationMin: 60, priceCents: 4000 });
    await syncOnce();
    const evId = (await lessonRow(id)).gcal_id!;
    await phone.rename(evId, "Emma (bring book)");
    await syncOnce();
    await syncOnce();
    const l = await lessonRow(id);
    expect([l.student_id, l.start, l.status]).toEqual([emma, `${D2}T17:00`, "scheduled"]);
  }, 60_000);

  it("phone: deleting a lesson's event cancels it and lists it for rescheduling", async () => {
    const id = await createLesson({ owner: { studentId: liam }, start: `${D3}T14:00`, durationMin: 90, priceCents: 4000 });
    await syncOnce();
    await phone.remove((await lessonRow(id)).gcal_id!);
    await syncUntil(async () => (await lessonRow(id)).status === "cancelled", "phone delete applied");
    const l = await lessonRow(id);
    expect([l.to_reschedule, l.cancel_reason, l.gcal_id]).toEqual([1, "Deleted in Google Calendar", null]);
  }, 60_000);

  it("both: the latest change wins", async () => {
    const id = await createLesson({ owner: { studentId: emma }, start: `${D3}T11:00`, durationMin: 60, priceCents: 4000 });
    await syncOnce();
    const evId = (await lessonRow(id)).gcal_id!;
    await phone.move(evId, `${D3}T12:00`, `${D3}T13:00`); // phone first…
    await new Promise((r) => setTimeout(r, 1500));
    await moveLesson(id, `${D3}T15:00`, 60); // …then the app
    await syncOnce();
    expect((await lessonRow(id)).start).toBe(`${D3}T15:00`);
    expect(eventTimes(await phone.get(evId))!.start).toBe(`${D3}T15:00`);
  }, 60_000);

  // ---------- busy times ----------

  it("busy: an event in the main calendar is busy time and triggers the overlap warning", async () => {
    personalEventId = (await g("/calendars/primary/events", "POST", {
      summary: "Tutor Planner test: Manicure", start: at(`${D2}T19:00`), end: at(`${D2}T20:00`),
    })).id;
    invalidateBusy();
    const busy = await busyBetween(`${D2}T00:00`, `${D3}T00:00`);
    expect(busy).toContainEqual({ start: `${D2}T19:00`, end: `${D2}T20:00` });
    expect(await busyOverlaps(`${D2}T19:30`, 60)).toHaveLength(1);
    expect(await busyOverlaps(`${D2}T20:00`, 60)).toHaveLength(0); // right after it is free
  }, 60_000);

  it("busy: an unrecognised event in Lessons is busy time with its title, until it's renamed to a student", async () => {
    const ev = await phone.create("Vasiliy 10am", `${D1}T08:00`, `${D1}T09:00`);
    await syncUntil(async () => (await getUnmatched()).some((u) => u.id === ev.id), "unmatched listed");
    invalidateBusy();
    expect(await busyBetween(`${D1}T00:00`, `${D2}T00:00`)).toContainEqual({ start: `${D1}T08:00`, end: `${D1}T09:00`, title: "Vasiliy 10am" });
    expect(await busyOverlaps(`${D1}T08:30`, 60)).toHaveLength(1);

    await phone.rename(ev.id, "Emma");
    await syncUntil(async () => (await db.select("SELECT 1 FROM lessons WHERE gcal_id=?", [ev.id])).length > 0, "renamed event imported");
    expect((await getUnmatched()).some((u) => u.id === ev.id)).toBe(false);
    invalidateBusy();
    expect((await busyBetween(`${D1}T00:00`, `${D2}T00:00`)).some((b) => b.title === "Vasiliy 10am")).toBe(false);
  }, 90_000);

  it("finally: the app and Google agree on every lesson", async () => {
    await syncOnce();
    const lessons = await db.select<{ id: number; start: string; duration_min: number; gcal_id: string | null; status: string; dirty: number }>(
      "SELECT * FROM lessons WHERE status <> 'cancelled'",
    );
    for (const l of lessons) {
      expect(l.dirty, `lesson ${l.id} still waiting to sync`).toBe(0);
      const ev = await phone.get(l.gcal_id!);
      expect(ev.status).toBe("confirmed");
      expect(eventTimes(ev), `lesson ${l.id}`).toEqual({ start: l.start, duration: l.duration_min });
    }
  }, 120_000);
});
