import { addDays, parseISO } from "date-fns";
import { getDb } from "../lib/db";
import { nowIso, today, toDate } from "../lib/time";
import { firstOnOrAfter, HORIZON_DAYS, occurrences } from "../domain/schedule";
import { createLesson } from "./lessons";
import type { Owner, Series } from "./types";

const dayBefore = (d: string) => toDate(addDays(parseISO(d), -1));
const dayAfter = (d: string) => toDate(addDays(parseISO(d), 1));
const horizon = () => toDate(addDays(new Date(), HORIZON_DAYS));

async function generate(s: Series, from: string, to: string): Promise<number> {
  const db = await getDb();
  const dates = occurrences(
    { weekday: s.weekday, startDate: s.start_date, everyWeeks: s.every_weeks, endDate: s.end_date },
    from,
    to,
  );
  const owner: Owner = s.student_id ? { studentId: s.student_id } : { groupId: s.group_id! };
  for (const d of dates)
    await createLesson({
      owner,
      start: `${d}T${s.start_time}`,
      durationMin: s.duration_min,
      priceCents: s.price_cents,
      seriesId: s.id,
    }, db);
  await db.execute("UPDATE series SET generated_until=? WHERE id=?", [to, s.id]);
  return dates.length;
}

export interface NewSeries {
  owner: Owner;
  weekday: number;
  startTime: string;
  durationMin: number;
  priceCents: number;
  everyWeeks: number;
  /** First possible date; the series starts on the first matching weekday on/after it. */
  fromDate: string;
  endDate: string | null;
}

export async function createSeries(n: NewSeries): Promise<{ id: number; created: number }> {
  const db = await getDb();
  const startDate = firstOnOrAfter(n.fromDate, n.weekday);
  const r = await db.execute(
    `INSERT INTO series (student_id, group_id, weekday, start_time, duration_min, price_cents, every_weeks,
     start_date, end_date, generated_until) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [
      n.owner.studentId ?? null, n.owner.groupId ?? null, n.weekday, n.startTime, n.durationMin,
      n.priceCents, n.everyWeeks, startDate, n.endDate, dayBefore(startDate),
    ],
  );
  const [s] = await db.select<Series>("SELECT * FROM series WHERE id=?", [r.lastInsertId]);
  const to = n.endDate && n.endDate < horizon() ? n.endDate : horizon();
  const created = await generate(s, startDate, to);
  return { id: s.id, created };
}

/** Keeps regular lessons filled in ~6 months ahead. Run on app start. */
export async function extendAllSeries(): Promise<number> {
  const db = await getDb();
  const h = horizon();
  const due = await db.select<Series>(
    "SELECT * FROM series WHERE generated_until < ? AND (end_date IS NULL OR generated_until < end_date)",
    [h],
  );
  let n = 0;
  for (const s of due) {
    const to = s.end_date && s.end_date < h ? s.end_date : h;
    n += await generate(s, dayAfter(s.generated_until), to);
  }
  return n;
}

export async function activeSeries(owner: Owner): Promise<Series[]> {
  const db = await getDb();
  const col = owner.studentId ? "student_id" : "group_id";
  return db.select<Series>(
    `SELECT * FROM series WHERE ${col} = ? AND (end_date IS NULL OR end_date >= ?) AND (end_date IS NULL OR end_date >= start_date)
     ORDER BY weekday, start_time`,
    [owner.studentId ?? owner.groupId!, today()],
  );
}

export async function allActiveSeries(): Promise<Series[]> {
  const db = await getDb();
  return db.select<Series>(
    "SELECT * FROM series WHERE (end_date IS NULL OR end_date >= ?) AND (end_date IS NULL OR end_date >= start_date) ORDER BY weekday, start_time",
    [today()],
  );
}

/**
 * Stops a regular slot after `lastDate`. Future lessons it created are removed, except ones that
 * were already moved or changed by hand (those stay as individual lessons).
 */
export async function endSeries(id: number, lastDate: string): Promise<void> {
  const db = await getDb();
  await db.execute("UPDATE series SET end_date=? WHERE id=?", [lastDate, id]);
  const doomed = await db.select<{ id: number; gcal_id: string | null }>(
    `SELECT id, gcal_id FROM lessons WHERE series_id=? AND start > ? AND status='scheduled' AND moved_from IS NULL`,
    [id, `${lastDate}T23:59`],
  );
  for (const l of doomed) {
    if (l.gcal_id) await db.execute("INSERT OR IGNORE INTO gcal_deletions (gcal_id) VALUES (?)", [l.gcal_id]);
    await db.execute("DELETE FROM attendees WHERE lesson_id=?", [l.id]);
    await db.execute("DELETE FROM lessons WHERE id=?", [l.id]);
  }
  await db.execute("UPDATE lessons SET updated_at=? WHERE series_id=?", [nowIso(), id]);
}

/** Moves a regular slot to a new weekday/time starting from a date; past lessons stay untouched. */
export async function changeSeries(
  s: Series,
  fromDate: string,
  next: { weekday: number; startTime: string; durationMin: number; priceCents: number; everyWeeks: number },
): Promise<void> {
  await endSeries(s.id, dayBefore(fromDate));
  await createSeries({
    owner: s.student_id ? { studentId: s.student_id } : { groupId: s.group_id! },
    ...next,
    fromDate,
    endDate: null,
  });
}
