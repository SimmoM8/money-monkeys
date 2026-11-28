import type { DateOnly } from "./database";

const pad = (n: number) => String(n).padStart(2, "0");

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

export function isDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

export function requireDate(value: string): DateOnly {
  if (!isDateOnly(value)) throw new Error("Enter a valid calendar date.");
  return value;
}

export function monthBounds(month: string): { start: DateOnly; end: DateOnly } {
  const start = requireDate(month + "-01");
  const year = Number(month.slice(0, 4));
  const number = Number(month.slice(5, 7));
  return { start, end: month + "-" + pad(daysInMonth(year, number)) };
}

export function swedenToday(now = new Date()): DateOnly {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return requireDate(part("year").padStart(4, "0") + "-" + part("month") + "-" + part("day"));
}

export function addDays(date: DateOnly, days: number): DateOnly {
  requireDate(date);
  const value = new Date(date + "T00:00:00.000Z");
  value.setUTCDate(value.getUTCDate() + days);
  return requireDate(value.toISOString().slice(0, 10));
}

export function occurrenceInMonth(anchor: DateOnly, month: string): DateOnly {
  requireDate(anchor);
  const { end } = monthBounds(month);
  const day = Math.min(Number(anchor.slice(8)), Number(end.slice(8)));
  return month + "-" + pad(day);
}

export function shiftMonth(month: string, delta: number): string {
  monthBounds(month);
  if (!Number.isSafeInteger(delta)) throw new Error("Invalid month offset.");
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + delta;
  const year = Math.floor(index / 12);
  if (year < 1 || year > 9999) return month;
  return String(year).padStart(4, "0") + "-" + pad(index % 12 + 1);
}
