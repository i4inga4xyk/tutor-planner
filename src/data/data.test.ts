import { beforeEach, describe, expect, it } from "vitest";
import initSqlJs from "sql.js";
import { migrate, setDb, wrapSqlJs, type Db } from "../lib/db";
import { saveGroup, saveStudent, listStudents } from "./students";
import { createSeries, endSeries, extendAllSeries } from "./series";
import {
  cancelLesson, createLesson, getLesson, markGiven, moveLesson, previousNotes, toRescheduleList,
} from "./lessons";
import { accountOf, accounts, addPayment } from "./payments";
import { seedSampleData } from "./seed";
import { addDays, parseISO } from "date-fns";
import { firstOnOrAfter } from "../domain/schedule";
import { toDate, today } from "../lib/time";

let db: Db;
beforeEach(async () => {
  const SQL = await initSqlJs();
  db = wrapSqlJs(new SQL.Database());
  await migrate(db);
  setDb(db);
});

const student = (name: string, due = 8) =>
  saveStudent({
    display_name: name, full_name: "", color: "#3b82f6", price_cents: 4000, duration_min: 60,
    pay_method: "card", due_after: due, meet_link: "", contact: "", about: "",
  });

describe("lessons & schedule", () => {
  it("creates weekly lessons and stops them from a date", async () => {
    const id = await student("Emma");
    const mon = (weeks: number) => toDate(addDays(parseISO(firstOnOrAfter(today(), 1)), 7 * (weeks + 1)));
    const { id: sid, created } = await createSeries({
      owner: { studentId: id }, weekday: 1, startTime: "15:00", durationMin: 60, priceCents: 4000,
      everyWeeks: 1, fromDate: mon(0), endDate: mon(3),
    });
    expect(created).toBe(4);
    const lessons = await db.select<{ id: number; start: string }>("SELECT id, start FROM lessons ORDER BY start");
    expect(lessons.map((l) => l.start)).toEqual([0, 1, 2, 3].map((w) => `${mon(w)}T15:00`));
    // A moved lesson survives when the schedule ends; untouched future ones are removed.
    const tue = toDate(addDays(parseISO(mon(3)), 1));
    await moveLesson(lessons[3].id, `${tue}T15:00`, 60, "Student asked");
    await endSeries(sid, mon(1));
    const left = await db.select<{ start: string }>("SELECT start FROM lessons ORDER BY start");
    expect(left.map((l) => l.start)).toEqual([`${mon(0)}T15:00`, `${mon(1)}T15:00`, `${tue}T15:00`]);
    expect(await extendAllSeries()).toBe(0);
  });

  it("remembers the original slot across several moves", async () => {
    const id = await student("Liam");
    const l = await createLesson({ owner: { studentId: id }, start: "2030-01-07T15:00", durationMin: 60, priceCents: 4000 });
    await moveLesson(l, "2030-01-08T15:00", 60);
    await moveLesson(l, "2030-01-09T17:30", 60);
    expect((await getLesson(l))!.moved_from).toBe("2030-01-07T15:00");
    await moveLesson(l, "2030-01-07T15:00", 60);
    expect((await getLesson(l))!.moved_from).toBeNull();
  });

  it("shows the previous lesson's notes on the next lesson", async () => {
    const id = await student("Mia");
    const a = await createLesson({ owner: { studentId: id }, start: "2030-01-07T15:00", durationMin: 60, priceCents: 4000 });
    const b = await createLesson({ owner: { studentId: id }, start: "2030-01-09T15:00", durationMin: 60, priceCents: 4000 });
    await markGiven(a, "Stopped at p. 42", "Ex. 3–5");
    const prev = await previousNotes((await getLesson(b))!);
    expect(prev).toMatchObject({ id: a, note_done: "Stopped at p. 42", note_homework: "Ex. 3–5" });
  });

  it("cancelling drops the Google event and can queue the lesson for rescheduling", async () => {
    const id = await student("Ava");
    const l = await createLesson({
      owner: { studentId: id }, start: "2030-01-07T15:00", durationMin: 60, priceCents: 4000, gcal: { id: "evt1", etag: null },
    });
    await cancelLesson(l, "Illness", true);
    expect(await db.select("SELECT * FROM gcal_deletions")).toEqual([{ gcal_id: "evt1" }]);
    expect((await toRescheduleList()).map((x) => x.id)).toEqual([l]);
    await moveLesson(l, "2030-01-10T15:00", 60);
    expect((await getLesson(l))!.status).toBe("scheduled");
    expect(await toRescheduleList()).toEqual([]);
  });
});

describe("payments", () => {
  it("counts only given lessons, per group member, oldest first", async () => {
    const a = await student("Ethan", 2);
    const b = await student("Olivia", 2);
    const g = await saveGroup({ name: "Weekend", color: "#0ea5b7", price_cents: 2500, duration_min: 90, meet_link: "", memberIds: [a, b] });
    const l1 = await createLesson({ owner: { groupId: g }, start: "2030-01-05T11:00", durationMin: 90, priceCents: 2500 });
    const l2 = await createLesson({ owner: { groupId: g }, start: "2030-01-12T11:00", durationMin: 90, priceCents: 2500 });
    await createLesson({ owner: { groupId: g }, start: "2030-01-19T11:00", durationMin: 90, priceCents: 2500 }); // not given
    await markGiven(l1, "", "");
    await markGiven(l2, "", "");
    await addPayment({ studentId: a, amountCents: 2500, paidOn: "2030-01-13", method: "cash", receiptSent: false });

    const acc = await accounts(await listStudents());
    expect(acc.get(a)!.balance.unpaid.map((u) => u.lessonId)).toEqual([l2]);
    expect(acc.get(a)!.due).toBe(false);
    expect(acc.get(b)!.balance.owedCents).toBe(5000);
    expect(acc.get(b)!.due).toBe(true);
  });
});

describe("sample data", () => {
  it("seeds a consistent preview database", async () => {
    await seedSampleData(db);
    const students = await listStudents();
    const liam = students.find((s) => s.display_name === "Liam Chen")!;
    const acc = await accountOf(liam);
    expect(acc.balance.unpaid).toHaveLength(8);
    expect(acc.due).toBe(true);
    expect(acc.payments.length).toBeGreaterThan(0);
  });
});
