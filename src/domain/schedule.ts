import { addDays, differenceInCalendarDays, parseISO } from "date-fns";
import { isoWeekday, toDate, type LocalDate } from "../lib/time";

export interface SeriesRule {
  /** 1 = Monday … 7 = Sunday */
  weekday: number;
  /** First occurrence (already on `weekday`). */
  startDate: LocalDate;
  everyWeeks: number;
  /** Inclusive; null = no end. */
  endDate: LocalDate | null;
}

/** The first date on or after `date` that falls on `weekday`. */
export function firstOnOrAfter(date: LocalDate, weekday: number): LocalDate {
  const d = parseISO(date);
  const diff = (weekday - isoWeekday(d) + 7) % 7;
  return toDate(addDays(d, diff));
}

/** Occurrence dates of a weekly rule within [from, to] (both inclusive). */
export function occurrences(rule: SeriesRule, from: LocalDate, to: LocalDate): LocalDate[] {
  const step = 7 * Math.max(1, rule.everyWeeks);
  const start = parseISO(rule.startDate);
  const last = rule.endDate && rule.endDate < to ? rule.endDate : to;
  const lo = from > rule.startDate ? from : rule.startDate;
  if (lo > last) return [];

  // Jump straight to the first occurrence >= lo.
  const offset = differenceInCalendarDays(parseISO(lo), start);
  let k = Math.max(0, Math.ceil(offset / step));
  const out: LocalDate[] = [];
  for (;;) {
    const d = toDate(addDays(start, k * step));
    if (d > last) break;
    out.push(d);
    k++;
  }
  return out;
}

/** How far ahead regular lessons are created in the calendar. */
export const HORIZON_DAYS = 26 * 7;
