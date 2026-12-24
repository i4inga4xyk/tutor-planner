import { getDb, type Db } from "../lib/db";
import { nowIso } from "../lib/time";
import type { Attendee, Lesson, LessonStatus, LessonView, Owner, Student } from "./types";

const VIEW = `
  SELECT l.*,
    COALESCE(s.display_name, g.name, '?') AS who,
    COALESCE(s.color, g.color, '#64748b') AS color,
    COALESCE(s.meet_link, g.meet_link, '') AS meet_link
  FROM lessons l
  LEFT JOIN students s ON s.id = l.student_id
  LEFT JOIN groups g ON g.id = l.group_id`;

export async function lessonsInRange(from: string, to: string): Promise<LessonView[]> {
  const db = await getDb();
  return db.select<LessonView>(`${VIEW} WHERE l.start >= ? AND l.start < ? ORDER BY l.start`, [from, to]);
}

export async function getLesson(id: number): Promise<LessonView | null> {
  const db = await getDb();
  const [l] = await db.select<LessonView>(`${VIEW} WHERE l.id = ?`, [id]);
  return l ?? null;
}

export async function attendeesOf(lessonId: number): Promise<Attendee[]> {
  const db = await getDb();
  return db.select<Attendee>(
    `SELECT a.*, s.display_name FROM attendees a JOIN students s ON s.id = a.student_id
     WHERE a.lesson_id = ? ORDER BY s.display_name COLLATE NOCASE`,
    [lessonId],
  );
}

export interface NewLesson {
  owner: Owner;
  start: string;
  durationMin: number;
  /** Individual: the lesson price. Group: price per student. */
  priceCents: number;
  seriesId?: number | null;
  gcal?: { id: string; etag: string | null };
}

export async function createLesson(n: NewLesson, db?: Db): Promise<number> {
  db ??= await getDb();
  const r = await db.execute(
    `INSERT INTO lessons (student_id, group_id, series_id, start, duration_min, gcal_id, gcal_etag, dirty, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [
      n.owner.studentId ?? null, n.owner.groupId ?? null, n.seriesId ?? null, n.start, n.durationMin,
      n.gcal?.id ?? null, n.gcal?.etag ?? null, 1, nowIso(),
    ],
  );
  const id = r.lastInsertId;
  const studentIds = n.owner.studentId
    ? [n.owner.studentId]
    : (await db.select<{ student_id: number }>(
        "SELECT student_id FROM group_members WHERE group_id = ?",
        [n.owner.groupId!],
      )).map((m) => m.student_id);
  for (const sid of studentIds)
    await db.execute(
      "INSERT INTO attendees (lesson_id, student_id, price_cents) VALUES (?,?,?)",
      [id, sid, n.priceCents],
    );
  return id;
}

async function row(db: Db, id: number): Promise<Lesson> {
  const [l] = await db.select<Lesson>("SELECT * FROM lessons WHERE id = ?", [id]);
  if (!l) throw new Error(`Lesson ${id} not found`);
  return l;
}

/** Moves a lesson (also used to give a cancelled lesson a new time). Remembers the original slot. */
export async function moveLesson(id: number, start: string, durationMin: number, reason = ""): Promise<void> {
  const db = await getDb();
  const l = await row(db, id);
  const original = l.moved_from ?? (l.start !== start ? l.start : null);
  const movedFrom = original === start ? null : original;
  const status: LessonStatus = l.status === "cancelled" ? "scheduled" : l.status;
  await db.execute(
    `UPDATE lessons SET start=?, duration_min=?, moved_from=?, move_reason=?, status=?, to_reschedule=0,
     dirty=1, updated_at=? WHERE id=?`,
    [start, durationMin, movedFrom, reason || l.move_reason, status, nowIso(), id],
  );
}

/** Drops the Google event of a lesson (on cancel/delete); restoring the lesson re-creates it. */
async function dropGcal(db: Db, l: Lesson): Promise<void> {
  if (!l.gcal_id) return;
  await db.execute("INSERT OR IGNORE INTO gcal_deletions (gcal_id) VALUES (?)", [l.gcal_id]);
  await db.execute("UPDATE lessons SET gcal_id=NULL, gcal_etag=NULL WHERE id=?", [l.id]);
}

export async function setStatus(id: number, status: Exclude<LessonStatus, "cancelled">): Promise<void> {
  const db = await getDb();
  await db.execute(
    "UPDATE lessons SET status=?, to_reschedule=0, cancel_reason='', dirty=1, updated_at=? WHERE id=?",
    [status, nowIso(), id],
  );
}

export async function cancelLesson(id: number, reason: string, toReschedule: boolean): Promise<void> {
  const db = await getDb();
  const l = await row(db, id);
  await dropGcal(db, l);
  await db.execute(
    "UPDATE lessons SET status='cancelled', cancel_reason=?, to_reschedule=?, dirty=0, updated_at=? WHERE id=?",
    [reason, toReschedule ? 1 : 0, nowIso(), id],
  );
}

export async function markGiven(id: number, noteDone: string, noteHomework: string): Promise<void> {
  const db = await getDb();
  await db.execute(
    `UPDATE lessons SET status='given', note_done=?, note_homework=?, to_reschedule=0, cancel_reason='',
     dirty=1, updated_at=? WHERE id=?`,
    [noteDone.trim(), noteHomework.trim(), nowIso(), id],
  );
}

export async function saveNotes(id: number, noteDone: string, noteHomework: string): Promise<void> {
  const db = await getDb();
  await db.execute("UPDATE lessons SET note_done=?, note_homework=? WHERE id=?", [
    noteDone.trim(), noteHomework.trim(), id,
  ]);
}

export async function setAttendee(lessonId: number, studentId: number, priceCents: number, present: boolean) {
  const db = await getDb();
  await db.execute("UPDATE attendees SET price_cents=?, present=? WHERE lesson_id=? AND student_id=?", [
    priceCents, present ? 1 : 0, lessonId, studentId,
  ]);
}

export async function deleteLesson(id: number): Promise<void> {
  const db = await getDb();
  const l = await row(db, id);
  await dropGcal(db, l);
  await db.execute("DELETE FROM attendees WHERE lesson_id=?", [id]);
  await db.execute("DELETE FROM lessons WHERE id=?", [id]);
}

/** The latest given lesson with notes before this one, with the same student or group. */
export async function previousNotes(l: Lesson): Promise<Lesson | null> {
  const db = await getDb();
  const col = l.student_id ? "student_id" : "group_id";
  const [prev] = await db.select<Lesson>(
    `SELECT * FROM lessons WHERE ${col} = ? AND start < ? AND status = 'given'
     AND (note_done <> '' OR note_homework <> '') ORDER BY start DESC LIMIT 1`,
    [l.student_id ?? l.group_id, l.start],
  );
  return prev ?? null;
}

/** Notes from all given lessons a student attended (individual and group), newest first. */
export async function notesHistory(studentId: number): Promise<LessonView[]> {
  const db = await getDb();
  return db.select<LessonView>(
    `${VIEW} WHERE l.status = 'given' AND (l.note_done <> '' OR l.note_homework <> '')
     AND l.id IN (SELECT lesson_id FROM attendees WHERE student_id = ?) ORDER BY l.start DESC`,
    [studentId],
  );
}

export async function toRescheduleList(): Promise<LessonView[]> {
  const db = await getDb();
  return db.select<LessonView>(`${VIEW} WHERE l.status = 'cancelled' AND l.to_reschedule = 1 ORDER BY l.start`);
}

/** Lessons a student attended or will attend, for the student page. */
export async function lessonsOfStudent(studentId: number): Promise<LessonView[]> {
  const db = await getDb();
  return db.select<LessonView>(
    `${VIEW} WHERE l.id IN (SELECT lesson_id FROM attendees WHERE student_id = ?) ORDER BY l.start`,
    [studentId],
  );
}

export const lessonOwner = (l: Pick<Lesson, "student_id" | "group_id">): Owner =>
  l.student_id ? { studentId: l.student_id } : { groupId: l.group_id! };

export const defaultPriceFor = (s: Pick<Student, "price_cents">): number => s.price_cents;
