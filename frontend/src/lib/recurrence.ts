import type { RecurrencePeriod } from "../types";

export const MAX_RECURRENCE_OCCURRENCES = 1000;

function parseDateKey(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new RangeError("invalid recurrence date");
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new RangeError("invalid recurrence date");
  }
  return date;
}

function dateKey(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function recurrenceDate(start: Date, period: RecurrencePeriod, occurrence: number): Date {
  const result = new Date(start);
  if (period === "MONTHLY") {
    const day = result.getUTCDate();
    result.setUTCDate(1);
    result.setUTCMonth(result.getUTCMonth() + occurrence);
    const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
    result.setUTCDate(Math.min(day, lastDay));
  } else if (period === "WEEKLY") {
    result.setUTCDate(result.getUTCDate() + occurrence * 7);
  } else if (period === "BIWEEKLY") {
    result.setUTCDate(result.getUTCDate() + occurrence * 14);
  } else if (period === "WEEKDAYS") {
    if (result.getUTCDay() === 0) result.setUTCDate(result.getUTCDate() + 1);
    if (result.getUTCDay() === 6) result.setUTCDate(result.getUTCDate() + 2);
    let remaining = occurrence;
    while (remaining > 0) {
      result.setUTCDate(result.getUTCDate() + 1);
      if (result.getUTCDay() >= 1 && result.getUTCDay() <= 5) remaining -= 1;
    }
  } else {
    result.setUTCDate(result.getUTCDate() + occurrence);
  }
  return result;
}

export function recurrenceDatesThrough(
  startDate: string,
  period: RecurrencePeriod,
  endDate: string,
): string[] {
  const start = parseDateKey(startDate);
  const end = parseDateKey(endDate);
  if (end < start) throw new RangeError("recurrence end must not precede due date");

  const dates: string[] = [];
  for (let index = 0; index <= MAX_RECURRENCE_OCCURRENCES; index += 1) {
    const candidate = recurrenceDate(start, period, index);
    if (candidate > end) {
      if (dates.length === 0) throw new RangeError("recurrence end must not precede first occurrence");
      return dates;
    }
    if (dates.length === MAX_RECURRENCE_OCCURRENCES) {
      throw new RangeError("recurrence exceeds 1000 occurrences");
    }
    dates.push(dateKey(candidate));
  }
  return dates;
}
