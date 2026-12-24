export type PayMethod = "cash" | "card";
export type LessonStatus = "scheduled" | "given" | "no_show" | "cancelled";

export interface Student {
  id: number;
  display_name: string;
  full_name: string;
  color: string;
  price_cents: number;
  duration_min: number;
  pay_method: PayMethod;
  due_after: number;
  meet_link: string;
  contact: string;
  about: string;
  archived: number;
  created_at: string;
}

export interface Group {
  id: number;
  name: string;
  color: string;
  price_cents: number;
  duration_min: number;
  meet_link: string;
  archived: number;
  created_at: string;
}

export interface GroupWithMembers extends Group {
  members: Student[];
}

export interface Series {
  id: number;
  student_id: number | null;
  group_id: number | null;
  weekday: number;
  start_time: string;
  duration_min: number;
  price_cents: number;
  every_weeks: number;
  start_date: string;
  end_date: string | null;
  generated_until: string;
}

export interface Lesson {
  id: number;
  student_id: number | null;
  group_id: number | null;
  series_id: number | null;
  start: string;
  duration_min: number;
  status: LessonStatus;
  moved_from: string | null;
  move_reason: string;
  cancel_reason: string;
  to_reschedule: number;
  note_done: string;
  note_homework: string;
  gcal_id: string | null;
  gcal_etag: string | null;
  dirty: number;
  updated_at: string;
}

/** A lesson joined with who it is for. */
export interface LessonView extends Lesson {
  who: string;
  color: string;
  meet_link: string;
}

export interface Attendee {
  lesson_id: number;
  student_id: number;
  price_cents: number;
  present: number;
  display_name: string;
}

export interface Payment {
  id: number;
  student_id: number;
  amount_cents: number;
  paid_on: string;
  method: PayMethod;
  receipt_sent: number;
  note: string;
  created_at: string;
}

export interface PaymentView extends Payment {
  display_name: string;
  full_name: string;
  color: string;
}

export type Owner = { studentId: number; groupId?: undefined } | { groupId: number; studentId?: undefined };
