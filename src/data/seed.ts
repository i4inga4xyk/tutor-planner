// Sample data for the browser preview only (`pnpm dev` without Tauri). Dates are relative to today
// so the preview always looks "alive". The real app starts empty.
import { addDays, startOfWeek } from "date-fns";
import { setDb, type Db } from "../lib/db";
import { toDate, toLocal } from "../lib/time";
import { saveGroup, saveStudent } from "./students";
import { createSeries } from "./series";
import { cancelLesson, markGiven, moveLesson } from "./lessons";
import { addPayment } from "./payments";
import type { Lesson, PayMethod } from "./types";

const NOTES = [
  ["Unit 5: past simple vs continuous. Stopped at p. 34.", "Workbook ex. 3–5, p. 35"],
  ["Speaking: travel stories. Vocabulary list 12.", "Write 10 sentences with new words"],
  ["Reading 'The Lost City', stopped at paragraph 4.", "Finish the text, answer questions 1–6"],
  ["Listening practice, IELTS part 2.", "Record a 2-minute answer"],
  ["Conditionals (1st and 2nd). Stopped at ex. 7.", "Ex. 7–9"],
];

export async function seedSampleData(db: Db): Promise<void> {
  setDb(db);
  const S = (display_name: string, full_name: string, color: string, price: number, pay: PayMethod, due: number, meet: string) =>
    saveStudent({
      display_name, full_name, color, price_cents: price * 100, duration_min: 60, pay_method: pay,
      due_after: due, meet_link: meet, contact: "", about: "",
    });

  const emma = await S("Emma Wilson", "Emma Rose Wilson", "#3b82f6", 40, "card", 8, "https://meet.google.com/kqw-xnbe-tpa");
  const liam = await S("Liam Chen", "Liam Michael Chen", "#f97316", 40, "card", 8, "https://meet.google.com/abc-defg-hij");
  const sofia = await S("Sofia Garcia", "", "#10b981", 35, "card", 8, "https://meet.google.com/sof-garc-ia1");
  const noah = await S("Noah Patel", "Noah Patel", "#8b5cf6", 40, "cash", 6, "");
  const mia = await S("Mia Johnson", "Mia Johnson", "#ec4899", 40, "cash", 8, "https://meet.google.com/mia-john-son");
  const ava = await S("Ava Brown", "", "#d4a106", 40, "cash", 8, "");
  const ethan = await S("Ethan", "Ethan Moore", "#64748b", 25, "cash", 8, "");
  const olivia = await S("Olivia", "Olivia Davis", "#64748b", 25, "cash", 8, "");
  const lucas = await S("Lucas", "Lucas Kim", "#64748b", 25, "card", 8, "");
  const group = await saveGroup({
    name: "Weekend group", color: "#0ea5b7", price_cents: 2500, duration_min: 90,
    meet_link: "https://meet.google.com/wkn-grp-001", memberIds: [ethan, olivia, lucas],
  });

  const from = toDate(addDays(startOfWeek(new Date(), { weekStartsOn: 1 }), -70));
  const slots: [{ studentId: number } | { groupId: number }, number, string, number, number][] = [
    [{ studentId: emma }, 1, "15:00", 60, 4000], [{ studentId: emma }, 3, "15:00", 60, 4000],
    [{ studentId: liam }, 1, "16:30", 60, 4000], [{ studentId: liam }, 4, "11:00", 60, 4000],
    [{ studentId: sofia }, 2, "10:00", 60, 3500], [{ studentId: sofia }, 5, "10:00", 60, 3500],
    [{ studentId: noah }, 1, "18:00", 60, 4000], [{ studentId: noah }, 4, "16:00", 60, 4000],
    [{ studentId: mia }, 2, "17:00", 60, 4000], [{ studentId: mia }, 5, "17:00", 60, 4000],
    [{ studentId: ava }, 3, "16:00", 60, 4000], [{ studentId: ava }, 6, "14:00", 60, 4000],
    [{ groupId: group }, 3, "18:00", 90, 2500], [{ groupId: group }, 6, "11:00", 90, 2500],
  ];
  for (const [owner, weekday, startTime, durationMin, priceCents] of slots)
    await createSeries({ owner, weekday, startTime, durationMin, priceCents, everyWeeks: 1, fromDate: from, endDate: null });

  // Past lessons: mostly given (with notes), a few cancelled, the last couple left unmarked.
  const now = toLocal(new Date());
  const recent = toLocal(addDays(new Date(), -2));
  const past = await db.select<Lesson>("SELECT * FROM lessons WHERE start < ? ORDER BY start", [now]);
  for (const [i, l] of past.entries()) {
    if (i % 23 === 7) await cancelLesson(l.id, "Student cancelled", false);
    else if (l.start > recent && i % 3 === 0) continue; // shows the "?" badge
    else {
      const [done, hw] = NOTES[i % NOTES.length];
      await markGiven(l.id, i % 4 === 3 ? "" : done, i % 4 === 3 ? "" : hw);
    }
  }

  // Move one upcoming lesson, and leave one cancelled lesson waiting for a new time.
  const upcoming = await db.select<Lesson>("SELECT * FROM lessons WHERE start > ? ORDER BY start LIMIT 6", [now]);
  if (upcoming[2]) {
    const u = upcoming[2];
    await moveLesson(u.id, `${toDate(addDays(new Date(u.start), 1))}T${u.start.slice(11)}`, u.duration_min, "Student asked");
  }
  if (upcoming[4]) await cancelLesson(upcoming[4].id, "Illness", true);

  // Payments: everyone has paid in chunks of 8 lessons, except their most recent few.
  const leaveUnpaid: Record<number, number> = { [emma]: 3, [liam]: 8, [sofia]: 4, [noah]: 6, [mia]: 5, [ava]: 2, [ethan]: 3, [olivia]: 5, [lucas]: 1 };
  const methods: Record<number, PayMethod> = { [noah]: "cash", [mia]: "cash", [ava]: "cash", [ethan]: "cash", [olivia]: "cash" };
  for (const [sid, keep] of Object.entries(leaveUnpaid).map(([k, v]) => [Number(k), v])) {
    const given = await db.select<{ start: string; price_cents: number }>(
      `SELECT l.start, a.price_cents FROM attendees a JOIN lessons l ON l.id = a.lesson_id
       WHERE a.student_id = ? AND l.status = 'given' AND a.present = 1 ORDER BY l.start`,
      [sid],
    );
    const toPay = given.slice(0, Math.max(0, given.length - keep));
    for (let i = 0; i < toPay.length; i += 8) {
      const chunk = toPay.slice(i, i + 8);
      const last = i + 8 >= toPay.length;
      await addPayment({
        studentId: sid,
        amountCents: chunk.reduce((s, c) => s + c.price_cents, 0),
        paidOn: toDate(addDays(new Date(chunk[chunk.length - 1].start), 1)),
        method: methods[sid] ?? "card",
        receiptSent: !(last && (sid === emma || sid === olivia)),
      });
    }
  }
}
