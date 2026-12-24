import { addMinutes, format, parseISO } from "date-fns";

/** Local wall-clock datetime string 'YYYY-MM-DDTHH:mm'. */
export type LocalDateTime = string;
/** 'YYYY-MM-DD' */
export type LocalDate = string;

export const toLocal = (d: Date): LocalDateTime => format(d, "yyyy-MM-dd'T'HH:mm");
export const toDate = (d: Date): LocalDate => format(d, "yyyy-MM-dd");
export const parseLocal = (s: string): Date => parseISO(s);
export const nowIso = (): string => new Date().toISOString();
export const today = (): LocalDate => toDate(new Date());

export const endOf = (start: LocalDateTime, durationMin: number): LocalDateTime =>
  toLocal(addMinutes(parseLocal(start), durationMin));

/** "5:30 PM" */
export const fmtTime = (s: LocalDateTime | Date): string =>
  format(typeof s === "string" ? parseLocal(s) : s, "h:mm a");

/** "5:30 – 6:30 PM" (drops the first AM/PM when both match) */
export function fmtTimeRange(start: LocalDateTime, durationMin: number): string {
  const a = parseLocal(start);
  const b = addMinutes(a, durationMin);
  const sameHalf = format(a, "a") === format(b, "a");
  return `${format(a, sameHalf ? "h:mm" : "h:mm a")} – ${format(b, "h:mm a")}`;
}

/** "Thu, Jan 14" */
export const fmtDay = (s: string | Date): string =>
  format(typeof s === "string" ? parseLocal(s) : s, "EEE, MMM d");

/** "Thu, Jan 14, 2027" */
export const fmtDayYear = (s: string | Date): string =>
  format(typeof s === "string" ? parseLocal(s) : s, "EEE, MMM d, yyyy");

/** "Jan 14, 2027" */
export const fmtDate = (s: string | Date): string =>
  format(typeof s === "string" ? parseLocal(s) : s, "MMM d, yyyy");

/** "HH:mm" (24h) from a time input value or LocalDateTime */
export const timePart = (s: LocalDateTime): string => s.slice(11, 16);
export const datePart = (s: LocalDateTime): LocalDate => s.slice(0, 10);

/** ISO weekday 1 = Monday … 7 = Sunday */
export const isoWeekday = (d: Date): number => ((d.getDay() + 6) % 7) + 1;

export const WEEKDAYS_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** "5:30 PM" from "17:30" */
export const fmtClock = (hhmm: string): string => fmtTime(`2000-01-01T${hhmm}`);
